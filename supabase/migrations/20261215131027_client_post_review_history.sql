create function public.client_post_review_history(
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
    and e.action in ('approved', 'changes_requested')
  order by e.occurred_at desc, e.id desc
  limit least(21, greatest(1, coalesce(page_size, 21)))
  offset greatest(0, coalesce(page_offset, 0));
$$;

revoke all on function public.client_post_review_history(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.client_post_review_history(uuid, integer, integer) to authenticated;
notify pgrst, 'reload schema';
