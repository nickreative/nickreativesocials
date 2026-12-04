create table public.client_analytics_reports (
  client text not null,
  kind text not null check (kind in ('audit', 'weekly')),
  period_start date not null,
  period_end date not null,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (client, kind, period_start),
  check (period_end >= period_start),
  check (kind <> 'weekly' or period_end = period_start + 6)
);

alter table public.client_analytics_reports enable row level security;
revoke all on public.client_analytics_reports from public, anon, authenticated;
grant select on public.client_analytics_reports to authenticated;
grant select, insert, update on public.client_analytics_reports to service_role;

create policy "studio and assigned clients read analytics"
on public.client_analytics_reports
for select to authenticated
using (
  (select auth.jwt()->'app_metadata'->>'role') = 'admin'
  or (
    (select auth.jwt()->'app_metadata'->>'role') = 'client'
    and client = (select auth.jwt()->'app_metadata'->>'client')
  )
);
