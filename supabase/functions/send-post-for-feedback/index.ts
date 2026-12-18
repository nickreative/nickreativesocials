const base = Deno.env.get("SUPABASE_URL");
const adminTo = Deno.env.get("NOTIFY_TO_EMAIL");
const from = Deno.env.get("POST_FEEDBACK_FROM_EMAIL") || "Nickreative Socials <reviews@notify.nickreative.com>";
const resendKey = Deno.env.get("RESEND_API_KEY");
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-region",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);

type Email = { subject: string; text: string; html: string };
type Review = {
  id: string;
  post_id: string;
  slot: number;
  caption: string | null;
  occurred_at: string;
  actor_name: string | null;
  notification_recipient_name: string | null;
  notification_recipient_email: string | null;
  notification_thumbnail_url: string | null;
  notification_email_id: string | null;
  admin_email_id: string | null;
};
type Recipient = { id: string; name: string };

class EmailRejected extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Resend returned ${status}`);
    this.status = status;
  }
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function thumbnailUrl(value: string | null) {
  try {
    const url = new URL(value || "");
    if (url.origin === base && url.pathname.startsWith("/storage/v1/object/public/social-media/")) {
      return url.href;
    }
  } catch {
    // Older posts may have no thumbnail.
  }
  return null;
}

function renderEmail(review: Review, receipt: boolean): Email {
  const caption = (review.caption || "").trim();
  const excerpt = caption.length > 500 ? caption.slice(0, 500).trimEnd() + "…" : caption;
  const slot = `Slot ${review.slot}`;
  const thumbnail = thumbnailUrl(review.notification_thumbnail_url);
  const loginLink = `https://nickreative.com/login/?next=review&post=${encodeURIComponent(review.post_id)}`;
  const subject = receipt ? `Sent for feedback — Liven Communities, ${slot}` : "New post ready for feedback";
  const message = receipt
    ? review.notification_recipient_name
      ? `${review.actor_name || "An admin"} sent ${slot} to ${review.notification_recipient_name} for feedback.`
      : `${review.actor_name || "An admin"} marked ${slot} as sent for feedback. Client email was turned off.`
    : `Hi ${review.notification_recipient_name}, a post for Liven Communities is ready for your feedback in ${slot}. Could you please review it when you get a chance?`;
  const linkText = "Sign in to review the post";
  const text = [message, excerpt, receipt ? "" : `${linkText}: ${loginLink}`].filter(Boolean).join("\n\n");
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.5;max-width:560px">
    <p>${escapeHtml(message)}</p>
    ${thumbnail ? `<img width="128" style="display:block;width:128px;max-width:100%;height:auto" src="${escapeHtml(thumbnail)}" alt="${slot} thumbnail">` : ""}
    ${excerpt ? `<p>${escapeHtml(excerpt).replaceAll("\n", "<br>")}</p>` : ""}
    ${receipt ? "" : `<p><a href="${escapeHtml(loginLink)}">${linkText}</a></p>`}
  </div>`;
  return { subject, text, html };
}

async function sendEmail(to: string, key: string, email: Email) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify({ from, to: [to], reply_to: adminTo, ...email }),
  });
  if (!response.ok) throw new EmailRejected(response.status);
  const result = await response.json();
  if (typeof result.id !== "string") throw new Error("Resend did not return an email ID");
  return result.id as string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in required." }, 401);

  let recorded = false;
  let clientSent = false;
  let receiptSent = false;
  try {
    const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default
      || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!base || !key) return json({ error: "Review request service unavailable." }, 503);

    const auth = await fetch(`${base}/auth/v1/user`, { headers: { apikey: key, Authorization: authorization } });
    if (!auth.ok) return json({ error: "Sign in required." }, 401);
    const admin = await auth.json();
    if (!uuid(admin.id) || admin.app_metadata?.role !== "admin") {
      return json({ error: "Admin access required." }, 403);
    }

    const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
    if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`;
    const rpc = (name: string, body: unknown) => fetch(`${base}/rest/v1/rpc/${name}`, {
      method: "POST", headers, body: JSON.stringify(body),
    });
    const input = await req.json().catch(() => null);
    if (input?.action === "recipients") {
      const response = await rpc("post_feedback_recipients", {});
      if (!response.ok) return json({ error: "Could not load reviewers." }, 502);
      const recipients: Recipient[] = await response.json();
      return json({ recipients: recipients.map(({ id, name }) => ({ id, name })) });
    }

    if (input?.action !== "send" || !uuid(input.postId) || !uuid(input.requestId)
        || (input.recipientId !== null && !uuid(input.recipientId))) {
      return json({ error: "Choose a saved post and a valid reviewer." }, 400);
    }
    const entry = await rpc("record_post_sent_for_feedback", {
      target_post_id: input.postId, request_id: input.requestId, admin_id: admin.id, recipient_id: input.recipientId,
    });
    if (!entry.ok) {
      const issue = await entry.json().catch(() => null);
      const message = issue?.code === "22023" ? issue.message : "Could not log this review request.";
      return json({ error: message }, entry.status === 400 ? 400 : 502);
    }
    const [review]: Review[] = await entry.json();
    recorded = true;
    clientSent = Boolean(review.notification_email_id);
    receiptSent = Boolean(review.admin_email_id);
    if ((!receiptSent || (input.recipientId && !clientSent))
        && Date.now() - new Date(review.occurred_at).getTime() >= 23 * 60 * 60 * 1000) {
      return json({ recorded, clientSent, receiptSent, expired: true });
    }

    async function markSent(field: "notification_email_id" | "admin_email_id", id: string) {
      const response = await fetch(`${base}/rest/v1/post_review_events?id=eq.${input.requestId}`, {
        method: "PATCH", headers, body: JSON.stringify({ [field]: id }),
      });
      if (!response.ok) throw new Error(`Could not record email delivery (${response.status})`);
    }

    if (!resendKey || !from || !adminTo) throw new Error("Review email configuration unavailable");
    if (review.notification_recipient_email && !clientSent) {
      if (/@resend\.dev\s*>?\s*$/i.test(from)) {
        return json({ recorded, clientSent, receiptSent, clientIssue: "test_sender" });
      }
      let id;
      try {
        id = await sendEmail(review.notification_recipient_email, `review-request/client/${review.id}`, renderEmail(review, false));
      } catch (error) {
        if (error instanceof EmailRejected && [400, 401, 403, 422].includes(error.status)) {
          console.error("Client review email rejected", error.status);
          return json({ recorded, clientSent, receiptSent, clientIssue: "rejected" });
        }
        throw error;
      }
      await markSent("notification_email_id", id);
      clientSent = true;
    }
    if (!receiptSent) {
      const id = await sendEmail(adminTo, `review-request/receipt/${review.id}`, renderEmail(review, true));
      await markSent("admin_email_id", id);
      receiptSent = true;
    }

    return json({ recorded, clientSent, receiptSent });
  } catch (error) {
    console.error("Post review request failed", error instanceof Error ? error.message : "Unknown error");
    return recorded
      ? json({ recorded, clientSent, receiptSent })
      : json({ error: "Could not complete this review request." }, 502);
  }
});
