create table public.post_media_cleanup (
  path text primary key,
  queued_at timestamptz not null default now()
);

alter table public.post_media_cleanup enable row level security;
revoke all on public.post_media_cleanup from public, anon, authenticated;
grant select, delete on public.post_media_cleanup to authenticated;

create policy "admins read pending post media cleanup"
on public.post_media_cleanup for select to authenticated
using ((select auth.jwt()->'app_metadata'->>'role') = 'admin');

create policy "admins acknowledge removed post media"
on public.post_media_cleanup for delete to authenticated
using (
  (select auth.jwt()->'app_metadata'->>'role') = 'admin'
  and not exists (
    select 1 from storage.objects
    where bucket_id = 'social-media' and name = post_media_cleanup.path
  )
);

create function public.advance_post_queue(target_client text, expected_slots uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  outgoing public.posts%rowtype;
  actual_slots uuid[];
  slot_number integer;
begin
  if auth.uid() is null or auth.jwt()->'app_metadata'->>'role' is distinct from 'admin' then
    raise exception 'Only portal admins can advance the post queue.' using errcode = '42501';
  end if;

  if target_client is null or target_client !~ '^[a-z0-9_-]+$' then
    raise exception 'Select a valid client.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('advance_post_queue:' || target_client, 0));
  perform id from public.posts where client = target_client and slot between 0 and 12 order by slot for update;

  select array_agg(p.id order by s.slot) into actual_slots
  from generate_series(1, 12) as s(slot)
  left join public.posts p on p.client = target_client and p.slot = s.slot;
  if expected_slots is distinct from actual_slots
    or exists (select 1 from public.posts where client = target_client and slot = 0) then
    raise exception 'The queue changed. Refresh it before adding a post.';
  end if;

  select * into outgoing from public.posts where client = target_client and slot = 12;
  if found then
    if exists (
      select 1 from public.feedback_receipts
      where post_id = outgoing.id and (status in ('pending', 'sending') or (status = 'failed' and attempts < 5))
    ) then
      raise exception 'The last post has a feedback email waiting to send. Try again after the email has been processed.';
    end if;

    with media_references as (
      select p.id as post_id, u.url
      from public.posts p
      cross join lateral unnest(array[p.thumbnail_url] || coalesce(p.media_urls, '{}') || coalesce(p.facebook_media_urls, '{}')) u(url)
      union all
      select r.post_id, u.url
      from public.feedback_receipts r
      cross join lateral unnest(array[r.thumbnail_url] || coalesce(r.media_urls, '{}')) u(url)
      union all
      select null::uuid, h.cover_url from public.story_highlights h
      union all
      select null::uuid, item->>'url'
      from public.story_highlights h cross join lateral jsonb_array_elements(h.media) item
    ), media_paths as (
      select post_id, split_part(split_part(url, '/storage/v1/object/public/social-media/', 2), '?', 1) as path
      from media_references
      where strpos(url, '/storage/v1/object/public/social-media/') > 0
    )
    insert into public.post_media_cleanup(path)
    select o.name from storage.objects o
    where o.bucket_id = 'social-media'
      and (
        starts_with(o.name, outgoing.client || '/post-' || outgoing.id || '/')
        or (
          starts_with(o.name, outgoing.client || '/post-')
          and exists (select 1 from media_paths where post_id = outgoing.id and path = o.name)
        )
      )
      and not exists (select 1 from media_paths where post_id is distinct from outgoing.id and path = o.name)
    on conflict (path) do nothing;

    delete from public.feedback_receipts where post_id = outgoing.id;
    delete from public.posts where id = outgoing.id;
  end if;

  for slot_number in reverse 11..1 loop
    update public.posts set slot = slot_number + 1 where client = target_client and slot = slot_number;
  end loop;
end;
$$;

revoke all on function public.advance_post_queue(text, uuid[]) from public, anon, authenticated;
grant execute on function public.advance_post_queue(text, uuid[]) to authenticated;
