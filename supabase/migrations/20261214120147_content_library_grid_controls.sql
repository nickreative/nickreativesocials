alter table public.content_library_posts
  add column trashed_at timestamptz,
  add column reference boolean not null default false;

alter policy "Assigned viewers read published library posts"
on public.content_library_posts using (
  trashed_at is null
  and published
  and (select auth.jwt()->'app_metadata'->>'role') = 'library_viewer'
  and library_slug = (select auth.jwt()->'app_metadata'->>'client')
);

create function public.reorder_content_library_posts(
  target_library text,
  current_order uuid[],
  desired_order uuid[]
) returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved_order uuid[];
  displayed_count integer := cardinality(current_order);
begin
  if (select auth.jwt()->'app_metadata'->>'role') is distinct from 'admin' then
    raise exception 'Studio access required' using errcode = '42501';
  end if;

  if displayed_count is null or displayed_count < 2
     or displayed_count is distinct from cardinality(desired_order)
     or not (current_order @> desired_order and desired_order @> current_order) then
    raise exception 'The requested order is invalid' using errcode = '22023';
  end if;

  perform 1 from public.content_library_posts
  where library_slug = target_library and trashed_at is null
  order by id for update;

  select array_agg(id order by position, updated_at desc, id)
    into saved_order from public.content_library_posts
    where library_slug = target_library and trashed_at is null;

  if saved_order[1:displayed_count] is distinct from current_order then
    raise exception 'The grid changed. Reload it and try again.' using errcode = '40001';
  end if;

  saved_order := desired_order || saved_order[displayed_count + 1:];
  update public.content_library_posts p
  set position = ranked.position
  from unnest(saved_order) with ordinality as ranked(id, position)
  where p.id = ranked.id and p.library_slug = target_library and p.trashed_at is null
    and p.position is distinct from ranked.position;
end;
$$;

revoke all on function public.reorder_content_library_posts(text, uuid[], uuid[]) from public, anon;
grant execute on function public.reorder_content_library_posts(text, uuid[], uuid[]) to authenticated;
