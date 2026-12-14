begin;

insert into public.content_libraries values ('access-test-library', 'Access Test Library');
insert into public.content_library_posts (id, library_slug, title, kind, media, published)
values
  ('d7f254e7-42ea-4ef7-94dc-3dc4b3e21301', 'quest-hotels', 'Access test published', 'photo',
   '[{"path":"quest-hotels/d7f254e7-42ea-4ef7-94dc-3dc4b3e21301/demo.jpg"}]', true),
  ('d7f254e7-42ea-4ef7-94dc-3dc4b3e21302', 'quest-hotels', 'Access test draft', 'photo',
   '[{"path":"quest-hotels/d7f254e7-42ea-4ef7-94dc-3dc4b3e21302/demo.jpg"}]', false),
  ('d7f254e7-42ea-4ef7-94dc-3dc4b3e21303', 'access-test-library', 'Access test other library', 'photo',
   '[{"path":"access-test-library/d7f254e7-42ea-4ef7-94dc-3dc4b3e21303/demo.jpg"}]', true);

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"admin"}}', true);
insert into storage.objects (bucket_id, name) values
  ('content-library', 'quest-hotels/d7f254e7-42ea-4ef7-94dc-3dc4b3e21301/demo.jpg'),
  ('content-library', 'quest-hotels/d7f254e7-42ea-4ef7-94dc-3dc4b3e21301/unreferenced.jpg'),
  ('content-library', 'quest-hotels/d7f254e7-42ea-4ef7-94dc-3dc4b3e21302/demo.jpg'),
  ('content-library', 'access-test-library/d7f254e7-42ea-4ef7-94dc-3dc4b3e21303/demo.jpg');

do $$
begin
  if (select count(*) from storage.objects where bucket_id = 'content-library' and name like '%d7f254e7%') <> 4 then
    raise exception 'Studio cannot access its test uploads';
  end if;
  update public.content_library_posts set caption = 'Edited by studio' where id = 'd7f254e7-42ea-4ef7-94dc-3dc4b3e21301';
  if not found then raise exception 'Studio cannot update posts'; end if;
end $$;

select set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"library_viewer","client":"quest-hotels"}}', true);
do $$
begin
  if (select array_agg(slug) from public.content_libraries) is distinct from array['quest-hotels'] then
    raise exception 'Quest library scope failed';
  end if;
  if (select array_agg(id::text) from public.content_library_posts where title like 'Access test%')
     is distinct from array['d7f254e7-42ea-4ef7-94dc-3dc4b3e21301'] then
    raise exception 'Quest post visibility failed';
  end if;
  if (select array_agg(name) from storage.objects where bucket_id = 'content-library' and name like '%d7f254e7%')
     is distinct from array['quest-hotels/d7f254e7-42ea-4ef7-94dc-3dc4b3e21301/demo.jpg'] then
    raise exception 'Quest read an unassigned, draft or unreferenced object';
  end if;
  update public.content_library_posts set caption = 'Forbidden' where id = 'd7f254e7-42ea-4ef7-94dc-3dc4b3e21301';
  if found then raise exception 'Quest could modify a post'; end if;
  if exists (select 1 from public.posts) then raise exception 'Quest could read CMS posts'; end if;
  begin
    insert into storage.objects (bucket_id, name)
    values ('content-library', 'quest-hotels/d7f254e7-42ea-4ef7-94dc-3dc4b3e21301/forbidden.jpg');
    raise exception 'Quest could upload a file';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"role":"authenticated","app_metadata":{"role":"client","client":"quest-hotels"},"user_metadata":{"role":"library_viewer","client":"quest-hotels"}}', true);
do $$
begin
  if exists (select 1 from public.content_library_posts) or
     exists (select 1 from storage.objects where bucket_id = 'content-library') then
    raise exception 'A CMS account or editable metadata granted library access';
  end if;
end $$;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'content-library') then
    raise exception 'Anonymous users could access private assets';
  end if;
  if has_table_privilege('public.content_library_posts', 'select') then
    raise exception 'Anonymous users have post read grants';
  end if;
end $$;

rollback;
