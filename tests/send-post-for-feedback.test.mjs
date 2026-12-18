import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";

const source = stripTypeScriptTypes(readFileSync(new URL(
  "../supabase/functions/send-post-for-feedback/index.ts", import.meta.url,
), "utf8"));
const base = "https://test.supabase.co";
const admin = "00000000-0000-0000-0000-000000000001";
const postId = "00000000-0000-0000-0000-000000000002";
const requestId = "00000000-0000-0000-0000-000000000003";
const recipientId = "00000000-0000-0000-0000-000000000004";
const notification = { action: "send", postId, requestId, recipientId };

function setup({
  role = "admin", rejectReceiptOnce = false, rejectClient = false, from,
} = {}) {
  let handle;
  let saved;
  const sent = [];
  const writes = [];
  const env = {
    SUPABASE_URL: base,
    SUPABASE_SERVICE_ROLE_KEY: "test-key",
    POST_FEEDBACK_FROM_EMAIL: from,
    NOTIFY_TO_EMAIL: "admin@example.test",
    RESEND_API_KEY: "test-key",
  };
  vm.runInNewContext(source, {
    Deno: { env: { get: name => env[name] }, serve: handler => { handle = handler; } },
    Response, URL, console: { error() {} },
    async fetch(url, options = {}) {
      const body = options.body ? JSON.parse(options.body) : undefined;
      if (url === `${base}/auth/v1/user`) {
        return Response.json({ id: admin, app_metadata: { role } });
      }
      if (url.endsWith("/rpc/post_feedback_recipients")) {
        return Response.json([{ id: recipientId, name: "Cristina", email: "reviewer@example.test" }]);
      }
      if (url.endsWith("/rpc/record_post_sent_for_feedback")) {
        writes.push(body);
        saved ??= {
          id: requestId, post_id: postId, actor_name: "Nick", slot: 3,
          caption: "An update <from Liven>\nSecond line",
          occurred_at: new Date().toISOString(),
          notification_thumbnail_url: `${base}/storage/v1/object/public/social-media/thumbnail.webp`,
          notification_recipient_name: body.recipient_id ? "Cristina" : null,
          notification_recipient_email: body.recipient_id ? "reviewer@example.test" : null,
        };
        return Response.json([saved]);
      }
      if (options.method === "PATCH") {
        Object.assign(saved, body);
        return new Response(null, { status: 204 });
      }
      if (url === "https://api.resend.com/emails") {
        sent.push({ ...body, key: options.headers["Idempotency-Key"] });
        if (rejectClient && body.to[0] === "reviewer@example.test") {
          return new Response(null, { status: 403 });
        }
        if (rejectReceiptOnce && body.to[0] === env.NOTIFY_TO_EMAIL) {
          rejectReceiptOnce = false;
          return new Response(null, { status: 502 });
        }
        return Response.json({ id: `email-${sent.length}` });
      }
      throw new Error("Unexpected fetch");
    },
  });
  return {
    sent, writes,
    invoke: body => handle(new Request(base, {
      method: "POST", headers: { Authorization: "Bearer test-user" }, body: JSON.stringify(body),
    })),
  };
}

test("emails the selected reviewer with an exact post link and sends the admin receipt", async () => {
  const { invoke, sent, writes } = setup();
  assert.deepEqual(await (await invoke({ action: "recipients" })).json(), {
    recipients: [{ id: recipientId, name: "Cristina" }],
  });
  assert.deepEqual(await (await invoke(notification)).json(), {
    recorded: true, clientSent: true, receiptSent: true,
  });
  assert.equal(writes[0].admin_id, admin);
  assert.equal(writes[0].recipient_id, recipientId);
  assert.deepEqual(sent[0].to, ["reviewer@example.test"]);
  assert.equal(sent[0].from, "Nickreative Socials <reviews@notify.nickreative.com>");
  assert.equal(sent[0].reply_to, "admin@example.test");
  assert.equal(sent[0].subject, "New post ready for feedback");
  assert.ok(sent[0].text.includes(`https://nickreative.com/login/?next=review&post=${postId}`));
  assert.match(sent[0].html, /Slot 3/);
  assert.match(sent[0].html, /&lt;from Liven&gt;<br>Second line/);
  assert.match(sent[0].html, /<img width="128"[^>]+thumbnail\.webp/);
  assert.deepEqual(sent[1].to, ["admin@example.test"]);
});

test("log-only requests send a receipt and skip the client email", async () => {
  const { invoke, sent } = setup();
  assert.deepEqual(await (await invoke({ ...notification, recipientId: null })).json(), {
    recorded: true, clientSent: false, receiptSent: true,
  });
  assert.deepEqual(sent.flatMap(email => email.to), ["admin@example.test"]);
  assert.match(sent[0].text, /Client email was turned off/);
});

test("a receipt retry leaves the already-sent client email alone", async () => {
  const { invoke, sent } = setup({ rejectReceiptOnce: true });
  assert.deepEqual(await (await invoke(notification)).json(), {
    recorded: true, clientSent: true, receiptSent: false,
  });
  await invoke(notification);
  await invoke(notification);
  assert.deepEqual(sent.map(email => email.key), [
    `review-request/client/${requestId}`, `review-request/receipt/${requestId}`, `review-request/receipt/${requestId}`,
  ]);
});

test("client accounts cannot list reviewers, record requests or send mail", async () => {
  const { invoke, sent, writes } = setup({ role: "client" });
  assert.equal((await invoke({ action: "recipients" })).status, 403);
  assert.equal((await invoke(notification)).status, 403);
  assert.equal(writes.length, 0);
  assert.equal(sent.length, 0);
});

test("a test sender records the review request and flags the blocked client email", async () => {
  const { invoke, sent, writes } = setup({ from: "Nickreative Socials <onboarding@resend.dev>" });
  assert.deepEqual(await (await invoke(notification)).json(), {
    recorded: true, clientSent: false, receiptSent: false, clientIssue: "test_sender",
  });
  assert.equal(writes.length, 1);
  assert.equal(sent.length, 0);
});

test("an explicit provider rejection is distinct from an unconfirmed send", async () => {
  const { invoke, sent } = setup({ rejectClient: true });
  assert.deepEqual(await (await invoke(notification)).json(), {
    recorded: true, clientSent: false, receiptSent: false, clientIssue: "rejected",
  });
  assert.deepEqual(sent.flatMap(email => email.to), ["reviewer@example.test"]);
});
