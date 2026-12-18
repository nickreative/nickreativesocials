export function createSendForFeedback(section, supabase, onRecorded) {
  const notify = section.querySelector("[data-notify]");
  const select = section.querySelector("select");
  const recipientField = select.closest("label");
  const button = section.querySelector("button");
  const status = section.querySelector("[role=status]");
  const pending = new Map();
  let postId;
  let recipientsLoaded = false;
  let loadingRecipients = false;

  function updateControls() {
    const request = pending.get(postId);
    notify.disabled = Boolean(request);
    recipientField.hidden = !notify.checked;
    select.disabled = Boolean(request) || loadingRecipients;
    button.disabled = Boolean(request?.sending) || (notify.checked && (!select.value || loadingRecipients));
    button.textContent = request?.sending ? "Sending…" : request?.retryLabel || "Send for feedback";
  }

  async function loadRecipients() {
    if (recipientsLoaded || loadingRecipients) return;
    loadingRecipients = true;
    updateControls();
    const { data, error } = await supabase.functions.invoke("send-post-for-feedback", {
      body: { action: "recipients" },
    });
    loadingRecipients = false;
    if (error || !data?.recipients?.length) {
      if (postId && notify.checked) status.textContent = "Could not load reviewers. Turn client email off and back on to retry.";
    } else {
      select.append(...data.recipients.map(({ id, name }) => new Option(name, id)));
      recipientsLoaded = true;
    }
    updateControls();
  }

  notify.addEventListener("change", () => {
    status.textContent = "";
    updateControls();
    if (notify.checked) loadRecipients();
  });
  select.addEventListener("change", updateControls);

  button.addEventListener("click", async () => {
    if (!postId || button.disabled) return;
    const id = postId;
    const request = pending.get(id) || {
      requestId: crypto.randomUUID(),
      recipientId: notify.checked ? select.value : null,
      recipientName: notify.checked ? select.selectedOptions[0].textContent : "",
    };
    pending.set(id, request);
    request.sending = true;
    request.message = "";
    request.retryLabel = request.recipientId ? "Retry client email" : "Retry receipt";
    status.textContent = "";
    updateControls();

    const { data, error } = await supabase.functions.invoke("send-post-for-feedback", {
      body: { action: "send", postId: id, requestId: request.requestId, recipientId: request.recipientId },
    });
    request.sending = false;
    if (data?.recorded) onRecorded(id);

    if (data?.receiptSent && (!request.recipientId || data.clientSent)) {
      pending.delete(id);
      request.message = request.recipientId
        ? `Email sent to ${request.recipientName}. Your receipt was sent.`
        : "Logged in review history. Your receipt was sent.";
    } else if (data?.clientIssue === "test_sender") {
      pending.delete(id);
      request.message = `Review history saved. Email to ${request.recipientName} was not sent. Resend is using a test sender. Your receipt was not sent.`;
    } else if (data?.clientIssue === "rejected") {
      request.message = `Review history saved. Resend rejected the email to ${request.recipientName}. Your receipt was not sent.`;
    } else if (data?.expired || error?.context?.status === 400) {
      pending.delete(id);
      request.message = data?.expired
        ? "This email retry has expired. Check the review history and your inbox before starting a new request."
        : "This saved post or reviewer is unavailable. Refresh and try again.";
    } else if (data?.recorded) {
      if (data.clientSent || !request.recipientId) request.retryLabel = "Retry receipt";
      request.message = data.clientSent
        ? `Email sent to ${request.recipientName}. Your receipt could not be confirmed.`
        : request.recipientId
          ? `Review history saved. Email to ${request.recipientName} could not be confirmed. Your receipt was not sent.`
          : "Review history saved. Your receipt could not be confirmed.";
    } else {
      request.message = "The CMS could not confirm the review request or email status.";
    }

    if (postId === id) {
      if (!pending.has(id)) {
        notify.checked = false;
        select.value = "";
      }
      status.textContent = request.message;
      updateControls();
    }
  });

  return {
    select(id) {
      postId = id;
      section.hidden = !id;
      const request = pending.get(id);
      notify.checked = Boolean(request?.recipientId);
      select.value = request?.recipientId || "";
      status.textContent = request?.message || "";
      updateControls();
    },
  };
}
