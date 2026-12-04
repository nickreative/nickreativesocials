alter table public.client_analytics_reports
  drop constraint client_analytics_reports_kind_check,
  add constraint client_analytics_reports_kind_check
    check (kind in ('audit', 'backfill', 'weekly'));
