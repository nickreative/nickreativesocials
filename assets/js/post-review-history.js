const pageSize = 20;
const actionLabels = {
  approved: "Approved",
  sent_for_feedback: "Sent for feedback",
  changes_requested: "Changes requested",
};
const brisbaneTime = new Intl.DateTimeFormat("en-AU", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Brisbane",
});

function textElement(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function reviewItem(event) {
  const item = document.createElement("li");
  const reviewer = [event.actor_name, event.actor_email]
    .filter((value, index, values) => value && values.indexOf(value) === index)
    .join(" · ");
  const time = textElement("time", brisbaneTime.format(new Date(event.occurred_at)) + " AEST");
  time.dateTime = event.occurred_at;
  if (event.source === "admin_email") time.textContent = "Email received " + time.textContent;
  item.append(textElement("strong", actionLabels[event.action]), textElement("span", reviewer || "Reviewer unavailable", "review-history-meta"), time);
  if (event.action === "sent_for_feedback" && Object.hasOwn(event, "admin_email_id")) {
    const recipient = event.notification_recipient_name;
    const client = recipient
      ? event.notification_email_id
        ? `Email sent to ${recipient}.`
        : `Email to ${recipient} has no send confirmation.`
      : "Client email was off.";
    const receipt = event.admin_email_id ? "Your receipt was sent." : "Your receipt has no send confirmation.";
    item.append(textElement("p", `${client} ${receipt}`, "review-history-copy"));
  }
  if (event.feedback) item.append(textElement("p", event.feedback, "review-history-copy"));
  return item;
}

export function createPostReviewHistory(root, supabase, { clientFacing = false } = {}) {
  const list = root.querySelector("ol");
  const status = root.querySelector("[role=status]");
  const more = root.querySelector("[data-review-more]");
  let postId;
  let request = 0;
  let offset = 0;

  async function load(append = false) {
    if (!postId || !root.open) return;
    const thisRequest = ++request;
    more.hidden = true;
    if (!append) {
      offset = 0;
      list.replaceChildren();
    }
    status.textContent = "Loading review history…";

    const query = clientFacing
      ? supabase.rpc("client_post_review_history", { target_post_id: postId, page_offset: offset, page_size: pageSize + 1 })
      : supabase.from("post_review_events")
        .select("id,action,actor_name,actor_email,feedback,occurred_at,source,notification_recipient_name,notification_email_id,admin_email_id")
        .eq("post_id", postId)
        .in("action", Object.keys(actionLabels))
        .order("occurred_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + pageSize);
    const { data, error } = await query;
    if (request !== thisRequest) return;
    if (error) {
      status.textContent = "Could not load review history.";
      more.textContent = "Retry";
      more.hidden = false;
      return;
    }
    const page = data.slice(0, pageSize);
    list.append(...page.map(reviewItem));
    offset += page.length;
    status.textContent = offset ? "" : "No review history found.";
    more.textContent = "Load older entries";
    more.hidden = data.length <= pageSize;
  }

  root.addEventListener("toggle", () => {
    if (root.open) load();
  });
  more.addEventListener("click", () => load(offset > 0));

  return {
    select(id) {
      request++;
      postId = id;
      offset = 0;
      root.open = false;
      root.hidden = !id;
      list.replaceChildren();
      status.textContent = "";
      more.hidden = true;
    },
    refresh(id) {
      if (id === postId) load();
    },
  };
}
