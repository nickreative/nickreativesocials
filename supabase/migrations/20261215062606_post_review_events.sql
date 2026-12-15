create table public.post_review_events (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  client text not null,
  slot integer not null,
  action text not null check (action in ('approved', 'changes_requested', 'revised')),
  actor_id uuid,
  actor_name text,
  actor_email text,
  caption text,
  feedback text,
  occurred_at timestamptz not null,
  source text not null default 'live' check (source in ('live', 'saved_receipt', 'latest_review')),
  admin_email_id text,
  unique (post_id, action, occurred_at)
);

alter table public.post_review_events enable row level security;
revoke all on public.post_review_events from public, anon, authenticated;
grant select on public.post_review_events to authenticated;
grant select, update (admin_email_id) on public.post_review_events to service_role;
create policy "Admins can read review history" on public.post_review_events
  for select to authenticated using ((select auth.jwt()->'app_metadata'->>'role') = 'admin');
create index post_review_events_client_time_idx on public.post_review_events
  (client, occurred_at desc, id desc);

-- Copy saved receipts first. A matching receipt has the reviewed caption and reviewer as recorded at the time.
insert into public.post_review_events
  (post_id, client, slot, action, actor_id, actor_name, actor_email, caption, feedback, occurred_at, source)
select post_id, client, slot, 'changes_requested', reviewer_id, reviewer_name, recipient_email,
  caption, feedback, submitted_at, 'saved_receipt'
from public.feedback_receipts
order by submitted_at, id
on conflict (post_id, action, occurred_at) do nothing;

-- Approval email history was never stored here. Recover the latest saved decision and use the current caption only for lookup.
insert into public.post_review_events
  (post_id, client, slot, action, actor_id, actor_name, actor_email, caption, feedback, occurred_at, source)
select p.id, p.client, p.slot, p.review_status, p.reviewed_by,
  coalesce(nullif(btrim(u.raw_user_meta_data->>'name'), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), '')),
  u.email, p.caption, p.review_feedback, p.reviewed_at, 'latest_review'
from public.posts p
left join auth.users u on u.id = p.reviewed_by
where p.review_status in ('approved', 'changes_requested') and p.reviewed_at is not null
on conflict (post_id, action, occurred_at) do nothing;

create function private.record_post_review_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor auth.users;
  event_action text;
  event_at timestamptz;
begin
  if auth.uid() is null then return new; end if;
  select * into actor from auth.users where id = auth.uid();

  if actor.raw_app_meta_data->>'role' = 'client'
    and actor.raw_app_meta_data->>'client' = new.client
    and new.reviewed_by = actor.id
    and new.reviewed_at is distinct from old.reviewed_at
    and new.review_status in ('approved', 'changes_requested') then
    event_action := new.review_status;
    event_at := new.reviewed_at;
  elsif actor.raw_app_meta_data->>'role' = 'admin'
    and old.reviewed_at is not null
    and (new.caption, new.media_urls, new.facebook_media_urls, new.facebook_mirror_primary, new.platform, new.aspect)
      is distinct from (old.caption, old.media_urls, old.facebook_media_urls, old.facebook_mirror_primary, old.platform, old.aspect) then
    event_action := 'revised';
    event_at := clock_timestamp();
  else
    return new;
  end if;

  insert into public.post_review_events
    (post_id, client, slot, action, actor_id, actor_name, actor_email, caption, feedback, occurred_at)
  values
    (new.id, new.client, new.slot, event_action, actor.id,
      coalesce(nullif(btrim(actor.raw_user_meta_data->>'name'), ''), nullif(btrim(actor.raw_user_meta_data->>'full_name'), '')),
      actor.email, new.caption, case when event_action = 'changes_requested' then new.review_feedback end, event_at)
  on conflict (post_id, action, occurred_at) do nothing;
  return new;
end;
$$;

revoke all on function private.record_post_review_event() from public, anon, authenticated;
create trigger capture_post_review_event after update on public.posts
for each row execute function private.record_post_review_event();
