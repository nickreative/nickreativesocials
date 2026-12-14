begin;

insert into public.content_libraries values ('grid-controls-test', 'Grid controls test');
insert into public.content_library_posts (id, library_slug, title, kind, media, position, published, trashed_at)
values
  ('fcbb88e3-b016-4e8e-bfec-ac0e49d88c01', 'grid-controls-test', 'First', 'photo', '[{"path":"grid-controls-test/fcbb88e3-b016-4e8e-bfec-ac0e49d88c01/a.jpg"}]', 0, true, null),
  ('fcbb88e3-b016-4e8e-bfec-ac0e49d88c02', 'grid-controls-test', 'Second', 'photo', '[{"path":"grid-controls-test/fcbb88e3-b016-4e8e-bfec-ac0e49d88c02/b.jpg"}]', 0, true, null),
  ('fcbb88e3-b016-4e8e-bfec-ac0e49d88c03', 'grid-controls-test', 'Unloaded', 'photo', '[{"path":"grid-controls-test/fcbb88e3-b016-4e8e-bfec-ac0e49d88c03/c.jpg"}]', 8, true, null),
  ('fcbb88e3-b016-4e8e-bfec-ac0e49d88c04', 'grid-controls-test', 'Trashed', 'photo', '[{"path":"grid-controls-test/fcbb88e3-b016-4e8e-bfec-ac0e49d88c04/d.jpg"}]', 0, true, now());
insert into storage.objects (bucket_id, name) values
  ('content-library', 'grid-controls-test/fcbb88e3-b016-4e8e-bfec-ac0e49d88c04/d.jpg');

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"admin"}}', true);

do $$
declare
  first_two uuid[] := array['fcbb88e3-b016-4e8e-bfec-ac0e49d88c01', 'fcbb88e3-b016-4e8e-bfec-ac0e49d88c02']::uuid[];
  swapped uuid[] := array[first_two[2], first_two[1]];
begin
  perform public.reorder_content_library_posts('grid-controls-test', first_two, swapped);
  if (select array_agg(title order by position, updated_at desc, id)
      from public.content_library_posts where library_slug = 'grid-controls-test' and trashed_at is null)
     is distinct from array['Second', 'First', 'Unloaded'] then
    raise exception 'Move failed to retain the unloaded tail';
  end if;
  begin
    perform public.reorder_content_library_posts('grid-controls-test', first_two, swapped);
    raise exception 'Reorder accepted stale input';
  exception when serialization_failure then null;
  end;
  if (select position from public.content_library_posts where id = 'fcbb88e3-b016-4e8e-bfec-ac0e49d88c04') <> 0 then
    raise exception 'Reorder touched Trash';
  end if;
end $$;

select set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"library_viewer","client":"grid-controls-test"}}', true);
do $$
begin
  if exists (select 1 from public.content_library_posts where title = 'Trashed' and library_slug = 'grid-controls-test')
     or exists (select 1 from storage.objects where bucket_id = 'content-library' and name like 'grid-controls-test/%') then
    raise exception 'A client still has access to a trashed post or its media';
  end if;
  begin
    perform public.reorder_content_library_posts('grid-controls-test', '{}'::uuid[], '{}'::uuid[]);
    raise exception 'Non-studio role called reorder';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
