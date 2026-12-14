create function public.save_content_library_order(
  target_library text,
  current_order uuid[],
  desired_order uuid[]
) returns table (id uuid, "position" integer, updated_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  applied_order uuid[];
  reply jsonb;
begin
  if (select auth.jwt()->'app_metadata'->>'role') is distinct from 'admin' then
    raise exception 'Studio access required' using errcode = '42501';
  end if;

  begin
    perform public.reorder_content_library_posts(target_library, current_order, desired_order);
  exception when serialization_failure then
    -- A retry can arrive after an earlier request committed but its response was lost.
    -- Check the order below before accepting the retry.
    null;
  end;

  select array_agg(p.id order by p.position, p.updated_at desc, p.id),
         jsonb_agg(jsonb_build_object('id', p.id, 'position', p.position, 'updated_at', p.updated_at))
    into applied_order, reply
  from (
    select posts.id, posts.position, posts.updated_at
    from public.content_library_posts posts
    where posts.library_slug = target_library and posts.trashed_at is null
    order by posts.position, posts.updated_at desc, posts.id
    limit cardinality(desired_order)
  ) p;

  if applied_order is distinct from desired_order then
    raise exception 'The grid changed in another tab.' using errcode = '40001';
  end if;

  return query
    select v.id, v.position, v.updated_at
    from jsonb_to_recordset(reply) as v(id uuid, "position" integer, updated_at timestamptz)
    order by v.position, v.updated_at desc, v.id;
end;
$$;

revoke all on function public.save_content_library_order(text, uuid[], uuid[]) from public, anon;
grant execute on function public.save_content_library_order(text, uuid[], uuid[]) to authenticated;
