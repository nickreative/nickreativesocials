alter table public.post_review_events
  add column original_receipt_url text,
  drop constraint post_review_events_source_check,
  add constraint post_review_events_source_check
    check (source in ('live', 'saved_receipt', 'latest_review', 'admin_email'));
