const pageSize = 20;
const actionLabels = {
  approved: "Approved",
  changes_requested: "Changes requested",
  revised: "Post revised",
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

function receiptItem(event, showSlot) {
  const item = document.createElement("li");
  const reviewer = [event.actor_name, event.actor_email]
    .filter((value, index, values) => value && values.indexOf(value) === index)
    .join(" · ");
  const title = actionLabels[event.action] + (showSlot ? ` · Slot ${event.slot} at the time` : "");
  const time = textElement("time", brisbaneTime.format(new Date(event.occurred_at)) + " AEST");
  time.dateTime = event.occurred_at;
  if (event.source === "admin_email") time.textContent = "Email received " + time.textContent;
  item.append(textElement("strong", title), textElement("span", reviewer || "Reviewer unavailable", "review-history-meta"), time);
  if (event.feedback) item.append(textElement("p", event.feedback, "review-history-copy"));
  if (event.caption || event.admin_email_id || event.original_receipt_url || event.source === "latest_review") {
    const detail = document.createElement("details");
    detail.append(textElement("summary", "Receipt details"));
    if (event.source === "latest_review") {
      detail.append(textElement("p", "Recovered from the last saved review. The caption below is the copy available when this entry was recovered.", "review-history-meta"));
    }
    if (event.caption) detail.append(textElement("p", event.caption, "review-history-copy"));
    if (event.admin_email_id) {
      detail.append(textElement("p", "Resend email ID " + event.admin_email_id, "review-history-meta"));
    }
    const evidence = event.original_receipt_url;
    if (evidence && /^https:\/\/(outlook\.live\.com|outlook\.office\.com)\//i.test(evidence)) {
      const link = textElement("a", "Open original approval email");
      link.href = evidence;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      detail.append(link);
    }
    item.append(detail);
  }
  return item;
}

export function createPostReviewHistory(root, supabase) {
  const scope = root.querySelector("select");
  const search = root.querySelector("form");
  const caption = search.querySelector("input");
  const list = root.querySelector("ol");
  const status = root.querySelector("[role=status]");
  const more = root.querySelector("[data-review-more]");
  let selected;
  let request = 0;
  let offset = 0;

  async function load(append = false) {
    if (!selected || !root.open) return;
    const thisRequest = ++request;
    const allPosts = scope.value === "client";
    search.hidden = !allPosts;
    more.hidden = true;
    if (!append) {
      offset = 0;
      list.replaceChildren();
    }
    status.textContent = "Loading review history…";

    let query = supabase.from("post_review_events")
      .select("id,slot,action,actor_name,actor_email,caption,feedback,occurred_at,source,admin_email_id,original_receipt_url")
      .eq("client", selected.client);
    if (!allPosts) query = query.eq("post_id", selected.id);
    const term = caption.value.trim();
    if (allPosts && term) query = query.ilike("caption", "%" + term.replace(/[\\%_]/g, "\\$&") + "%");
    const { data, error } = await query.order("occurred_at", { ascending: false })
      .order("id", { ascending: false }).range(offset, offset + pageSize);
    if (request !== thisRequest) return;
    if (error) {
      status.textContent = "Could not load review history.";
      more.textContent = "Retry";
      more.hidden = false;
      return;
    }
    const page = data.slice(0, pageSize);
    list.append(...page.map(item => receiptItem(item, allPosts)));
    offset += page.length;
    status.textContent = offset ? "" : "No review history found.";
    more.textContent = "Load older entries";
    more.hidden = data.length <= pageSize;
  }

  root.addEventListener("toggle", () => {
    if (root.open) load();
  });
  scope.addEventListener("change", () => load());
  search.addEventListener("submit", event => {
    event.preventDefault();
    load();
  });
  more.addEventListener("click", () => load(offset > 0));

  return {
    select(post) {
      request++;
      selected = post;
      root.open = false;
      scope.options[0].disabled = !post?.id;
      scope.value = post?.id ? "post" : "client";
      caption.value = "";
      list.replaceChildren();
      status.textContent = "";
      more.hidden = true;
    },
  };
}
