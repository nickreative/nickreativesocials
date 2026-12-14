create table public.content_libraries (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null
);

create table public.content_library_posts (
  id uuid primary key,
  library_slug text not null references public.content_libraries(slug),
  title text not null check (char_length(title) between 1 and 120),
  caption text not null default '' check (char_length(caption) <= 2200),
  kind text not null check (kind in ('photo', 'carousel', 'reel')),
  media jsonb not null,
  cover_path text,
  position integer not null default 0 check (position >= 0),
  published boolean not null default false,
  updated_at timestamptz not null default now(),
  check (
    case when jsonb_typeof(media) = 'array' then
      case kind
        when 'carousel' then jsonb_array_length(media) between 2 and 20
        else jsonb_array_length(media) = 1
      end
    else false end
  )
);

create index content_library_posts_feed_idx
  on public.content_library_posts (library_slug, position, updated_at desc, id);

alter table public.content_libraries enable row level security;
alter table public.content_library_posts enable row level security;
revoke all on public.content_libraries, public.content_library_posts from anon, authenticated;
grant select on public.content_libraries to authenticated;
grant select, insert, update on public.content_library_posts to authenticated;

create policy "Studio and assigned viewers read their libraries"
on public.content_libraries for select to authenticated using (
  (select auth.jwt()->'app_metadata'->>'role') = 'admin'
  or (
    (select auth.jwt()->'app_metadata'->>'role') = 'library_viewer'
    and slug = (select auth.jwt()->'app_metadata'->>'client')
  )
);

create policy "Studio manages library posts"
on public.content_library_posts for all to authenticated
using ((select auth.jwt()->'app_metadata'->>'role') = 'admin')
with check ((select auth.jwt()->'app_metadata'->>'role') = 'admin');

create policy "Assigned viewers read published library posts"
on public.content_library_posts for select to authenticated using (
  published
  and (select auth.jwt()->'app_metadata'->>'role') = 'library_viewer'
  and library_slug = (select auth.jwt()->'app_metadata'->>'client')
);

insert into public.content_libraries (slug, name) values ('quest-hotels', 'Quest Hotels');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'content-library', 'content-library', false, 524288000,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
);

create policy "Studio reads library storage"
on storage.objects for select to authenticated using (
  bucket_id = 'content-library' and (select auth.jwt()->'app_metadata'->>'role') = 'admin'
);

create policy "Studio uploads library storage"
on storage.objects for insert to authenticated with check (
  bucket_id = 'content-library'
  and (select auth.jwt()->'app_metadata'->>'role') = 'admin'
  and array_length(storage.foldername(objects.name), 1) = 2
  and (storage.foldername(objects.name))[2] ~ '^[a-f0-9-]{36}$'
  and exists (
    select 1 from public.content_libraries l where l.slug = (storage.foldername(objects.name))[1]
  )
);

create policy "Assigned viewers read published library assets"
on storage.objects for select to authenticated using (
  bucket_id = 'content-library'
  and (select auth.jwt()->'app_metadata'->>'role') = 'library_viewer'
  and (storage.foldername(objects.name))[1] = (select auth.jwt()->'app_metadata'->>'client')
  and exists (
    select 1 from public.content_library_posts p
    where p.published
      and p.library_slug = (storage.foldername(objects.name))[1]
      and p.id::text = (storage.foldername(objects.name))[2]
      and (p.cover_path = objects.name or p.media @> jsonb_build_array(jsonb_build_object('path', objects.name)))
  )
);

create policy "Studio removes unreferenced library assets"
on storage.objects for delete to authenticated using (
  bucket_id = 'content-library'
  and (select auth.jwt()->'app_metadata'->>'role') = 'admin'
  and not exists (
    select 1 from public.content_library_posts p
    where p.library_slug = (storage.foldername(objects.name))[1]
      and p.id::text = (storage.foldername(objects.name))[2]
      and (p.cover_path = objects.name or p.media @> jsonb_build_array(jsonb_build_object('path', objects.name)))
  )
);

create function public.set_content_library_post_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

revoke all on function public.set_content_library_post_updated_at() from public;
create trigger update_content_library_post_timestamp
before update on public.content_library_posts
for each row execute function public.set_content_library_post_updated_at();
