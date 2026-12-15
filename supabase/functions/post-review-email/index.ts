const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const WEBHOOK_SECRET = Deno.env.get("WEBHOOK_SECRET");
const NOTIFY_TO_EMAIL = Deno.env.get("NOTIFY_TO_EMAIL");
const FROM_EMAIL = Deno.env.get("FROM_EMAIL");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");

function receiptHeaders() {
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) key = JSON.parse(keys).default || key;
  if (!key || !SUPABASE_URL) throw new Error("Review receipt configuration unavailable");
  return key.startsWith("sb_secret_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}

Deno.serve(async (req) => {
  try {
    // Only allow requests carrying our private webhook secret
    const incomingSecret = req.headers.get("x-webhook-secret");

    if (!WEBHOOK_SECRET || incomingSecret !== WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }

    const payload = await req.json();

    const post = payload.record;
    const oldPost = payload.old_record;

    // Only care about actual post updates
    if (payload.type !== "UPDATE" || !post) {
      return Response.json({ ok: true, skipped: true });
    }

    const newStatus = post.review_status;
    const oldStatus = oldPost?.review_status;

    // Don't send another email if something unrelated on the row changed
    if (!newStatus || (newStatus === oldStatus && post.review_feedback === oldPost?.review_feedback && post.reviewed_at === oldPost?.reviewed_at)) {
      return Response.json({ ok: true, skipped: true });
    }

    if (!["approved", "changes_requested"].includes(newStatus)) {
      return Response.json({ ok: true, skipped: true });
    }
    if (!post.id || !post.reviewed_at || !post.reviewed_by) {
      return Response.json({ ok: true, skipped: true });
    }

    const headers = receiptHeaders();
    const query = new URLSearchParams({
      post_id: `eq.${post.id}`,
      client: `eq.${post.client}`,
      action: `eq.${newStatus}`,
      actor_id: `eq.${post.reviewed_by}`,
      occurred_at: `eq.${post.reviewed_at}`,
      select: "id,actor_name,actor_email,admin_email_id",
      limit: "1",
    });
    const receiptResponse = await fetch(`${SUPABASE_URL}/rest/v1/post_review_events?${query}`, { headers });
    if (!receiptResponse.ok) throw new Error(`Review receipt lookup failed (${receiptResponse.status})`);
    const [receipt] = await receiptResponse.json();
    if (!receipt || receipt.admin_email_id) return Response.json({ ok: true, skipped: true });
    const reviewer = receipt.actor_name && receipt.actor_email && receipt.actor_name !== receipt.actor_email
      ? `${receipt.actor_name} (${receipt.actor_email})`
      : receipt.actor_name || receipt.actor_email || "Reviewer details unavailable";
    const reviewedAt = new Intl.DateTimeFormat("en-AU", {
      dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Brisbane",
    }).format(new Date(post.reviewed_at));

    const client = post.client || "Client";
    const slot = post.slot ?? "Unknown";
    const platform = post.platform || "";
    const feedback = post.review_feedback || "";
    const caption = post.caption || "";

    const subject =
      newStatus === "approved"
        ? `${client} — Slot ${slot} approved`
        : `${client} — changes requested for Slot ${slot}`;

    const statusText =
      newStatus === "approved"
        ? "APPROVED"
        : "CHANGES REQUESTED";

    const captionPreview =
      caption.length > 250
        ? caption.slice(0, 250) + "…"
        : caption;

    const html = `
      <div style="font-family:Arial,Helvetica,sans-serif;line-height:1.5;max-width:600px">
        <h2>${escapeHtml(statusText)}</h2>

        <p>
          <strong>Client:</strong> ${escapeHtml(String(client))}<br>
          <strong>Slot:</strong> ${escapeHtml(String(slot))}<br>
          <strong>Platform:</strong> ${escapeHtml(String(platform))}<br>
          <strong>Reviewed by:</strong> ${escapeHtml(reviewer)}<br>
          <strong>Reviewed:</strong> ${escapeHtml(reviewedAt)} AEST
        </p>

        ${
          newStatus === "changes_requested"
            ? `<p><strong>Requested changes:</strong><br>${escapeHtml(feedback).replace(/\n/g, "<br>")}</p>`
            : ""
        }

        ${
          captionPreview
            ? `<p><strong>Post:</strong><br>${escapeHtml(captionPreview).replace(/\n/g, "<br>")}</p>`
            : ""
        }
      </div>
    `;

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `post-review-${receipt.id}`,
      },
      body: JSON.stringify({
        from: FROM_EMAIL,
        to: [NOTIFY_TO_EMAIL],
        subject: subject,
        html: html,
      }),
    });

    const result = await response.json();

    if (!response.ok) {
      console.error("Resend error:", result);
      return Response.json(result, { status: 500 });
    }
    if (typeof result.id === "string") {
      const idFilter = new URLSearchParams({ id: `eq.${receipt.id}` });
      const update = await fetch(`${SUPABASE_URL}/rest/v1/post_review_events?${idFilter}`, {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ admin_email_id: result.id }),
      });
      if (!update.ok) throw new Error(`Review email receipt update failed (${update.status})`);
    }

    return Response.json({
      ok: true,
      email: result,
    });

  } catch (error) {
    console.error(error);

    return Response.json(
      { error: String(error) },
      { status: 500 }
    );
  }
});

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
