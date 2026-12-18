alter table public.post_review_events
  drop constraint post_review_events_action_check,
  add constraint post_review_events_action_check
    check (action in ('approved', 'changes_requested', 'revised', 'sent_for_feedback')),
  add column notification_recipient_id uuid,
  add column notification_recipient_name text,
  add column notification_recipient_email text,
  add column notification_email_id text,
  add column notification_thumbnail_url text;

grant update (notification_email_id) on public.post_review_events to service_role;

create function public.post_feedback_recipients()
returns table (id uuid, name text, email text)
language sql stable security definer set search_path = ''
as $$
  select u.id, initcap(split_part(u.email, '@', 1)), u.email::text
  from auth.users u
  where u.raw_app_meta_data->>'role' = 'client'
    and u.raw_app_meta_data->>'client' = 'livencommunities'
    and lower(split_part(u.email, '@', 1)) in ('cristina', 'kirsten')
    and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until <= now())
  order by 2;
$$;

create function public.record_post_sent_for_feedback(
  target_post_id uuid, request_id uuid, admin_id uuid, recipient_id uuid
)
returns setof public.post_review_events
language plpgsql security definer set search_path = ''
as $$
declare
  actor auth.users;
  post public.posts;
  event public.post_review_events;
  recipient_email text;
  recipient_name text;
begin
  select * into actor from auth.users where id = admin_id;
  if actor.raw_app_meta_data->>'role' is distinct from 'admin' then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  if recipient_id is not null then
    select r.email, r.name into recipient_email, recipient_name
    from public.post_feedback_recipients() r where r.id = recipient_id;
    if not found then
      raise exception 'Reviewer unavailable' using errcode = '22023';
    end if;
  end if;

  select * into post from public.posts
  where id = target_post_id and client = 'livencommunities'
  for update;
  if not found then
    raise exception 'Saved post not found' using errcode = '22023';
  end if;

  select * into event from public.post_review_events where id = request_id;
  if found then
    if event.action <> 'sent_for_feedback'
       or event.actor_id is distinct from admin_id
       or event.post_id is distinct from target_post_id
       or event.notification_recipient_id is distinct from recipient_id
       or (recipient_id is not null and event.notification_recipient_email is distinct from recipient_email) then
      raise exception 'Review request does not match' using errcode = '22023';
    end if;
    return next event;
    return;
  end if;

  if nullif(btrim(post.caption), '') is null
     and coalesce(cardinality(post.media_urls), 0) = 0
     and coalesce(cardinality(post.facebook_media_urls), 0) = 0
     and post.thumbnail_url is null then
    raise exception 'Save post content before sending for feedback' using errcode = '22023';
  end if;

  insert into public.post_review_events (
    id, post_id, client, slot, action, actor_id, actor_name, actor_email,
    caption, occurred_at, notification_recipient_id, notification_recipient_name,
    notification_recipient_email, notification_thumbnail_url
  ) values (
    request_id, post.id, post.client, post.slot, 'sent_for_feedback', actor.id,
    coalesce(nullif(btrim(actor.raw_user_meta_data->>'name'), ''),
             nullif(btrim(actor.raw_user_meta_data->>'full_name'), ''),
             nullif(initcap(regexp_replace(split_part(actor.email, '@', 1), '[._-]+', ' ', 'g')), '')),
    actor.email, post.caption, clock_timestamp(), recipient_id,
    recipient_name,
    recipient_email,
    post.thumbnail_url
  ) returning * into event;

  return next event;
end;
$$;

revoke all on function public.post_feedback_recipients() from public, anon, authenticated;
grant execute on function public.post_feedback_recipients() to service_role;
revoke all on function public.record_post_sent_for_feedback(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.record_post_sent_for_feedback(uuid, uuid, uuid, uuid) to service_role;

create or replace function public.client_post_review_history(
  target_post_id uuid,
  page_offset integer default 0,
  page_size integer default 21
)
returns table (action text, actor_name text, feedback text, occurred_at timestamptz, source text)
language sql stable security definer set search_path = ''
as $$
  select e.action,
    coalesce(
      nullif(btrim(e.actor_name), ''),
      nullif(btrim(initcap(regexp_replace(split_part(e.actor_email, '@', 1), '[._-]+', ' ', 'g'))), '')
    ),
    e.feedback, e.occurred_at, e.source
  from public.post_review_events e
  join public.posts p on p.id = e.post_id and p.client = e.client
  where (select auth.uid()) is not null
    and (select auth.jwt()->'app_metadata'->>'role') = 'client'
    and e.client = (select auth.jwt()->'app_metadata'->>'client')
    and e.post_id = target_post_id
    and e.action in ('approved', 'changes_requested', 'sent_for_feedback')
  order by e.occurred_at desc, e.id desc
  limit least(21, greatest(1, coalesce(page_size, 21)))
  offset greatest(0, coalesce(page_offset, 0));
$$;

notify pgrst, 'reload schema';
