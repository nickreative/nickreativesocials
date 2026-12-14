begin;

insert into public.content_libraries values ('order-versions-test', 'Order versions test');
insert into public.content_library_posts (id, library_slug, title, kind, media, position)
values
  ('fcbb88e3-b016-4e8e-bfec-ac0e49d89c01', 'order-versions-test', 'First', 'photo', '[{}]', 11),
  ('fcbb88e3-b016-4e8e-bfec-ac0e49d89c02', 'order-versions-test', 'Second', 'photo', '[{}]', 21),
  ('fcbb88e3-b016-4e8e-bfec-ac0e49d89c03', 'order-versions-test', 'Unloaded', 'photo', '[{}]', 31);

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"admin"}}', true);
do $$
declare
  initial uuid[] := array['fcbb88e3-b016-4e8e-bfec-ac0e49d89c01', 'fcbb88e3-b016-4e8e-bfec-ac0e49d89c02']::uuid[];
  desired uuid[] := array[initial[2], initial[1]];
  returned_order uuid[];
  returned_positions integer[];
begin
  select array_agg(r.id order by r.position), array_agg(r.position order by r.position)
    into returned_order, returned_positions
  from public.save_content_library_order('order-versions-test', initial, desired) r;
  if returned_order is distinct from desired or returned_positions is distinct from array[1,2] then
    raise exception 'Reorder did not return the committed positions';
  end if;
  if (select position from public.content_library_posts where id = 'fcbb88e3-b016-4e8e-bfec-ac0e49d89c03') <> 3 then
    raise exception 'Reorder did not retain the unloaded tail';
  end if;
  if exists (
    select 1 from public.save_content_library_order('order-versions-test', initial, desired) r
    join public.content_library_posts p on r.id = p.id
    where r.updated_at is distinct from p.updated_at or r.position is distinct from p.position
  ) then
    raise exception 'Retry did not return the same committed versions';
  end if;
  begin
    perform public.save_content_library_order('order-versions-test', initial, initial);
    raise exception 'A stale concurrent edit unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"library_viewer","client":"order-versions-test"}}', true);
do $$
begin
  begin
    perform public.save_content_library_order('order-versions-test', '{}'::uuid[], '{}'::uuid[]);
    raise exception 'Client could call the studio function';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
