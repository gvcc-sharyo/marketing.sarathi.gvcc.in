-- Up Migration
-- Monthly website checks (Phase 6, step 6a). The platform starts a fresh website report each month for a business
-- that bought SEO or GEO.
-- 1. app.site_report.source says who started a report: the platform owner ('owner', every report so far) or the
--    monthly tick ('monthly'). Alters app.site_report (one column with a default): deploy when idle, as 0039.
-- 2. Which businesses get a monthly check is derived, not stored: a customer business that is not closed or being
--    closed, and has SEO or GEO set up or working. The tick has no brand to isolate by, so it asks a definer
--    function, as brands_with_auto_plan does. The definer may read only the SEO and GEO rows of app.brand_service.

alter table app.site_report
  add column source text not null default 'owner' check (source in ('owner', 'monthly'));

grant create on schema app to mkt_definer;

create policy definer_read_search_services on app.brand_service for select to mkt_definer
  using (service_key in ('seo', 'geo'));
grant select (brand_id, service_key, state) on app.brand_service to mkt_definer;

create function app.brands_with_monthly_check() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id from app.brand b
   where b.kind = 'customer' and b.status not in ('closed', 'offboarding')
     and exists (
       select 1 from app.brand_service s
        where s.brand_id = b.id and s.service_key in ('seo', 'geo') and s.state in ('setting_up', 'working')
     )
   order by b.created_at, b.id
$$;
alter function app.brands_with_monthly_check() owner to mkt_definer;
revoke all on function app.brands_with_monthly_check() from public;
grant execute on function app.brands_with_monthly_check() to mkt_app;

revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.brands_with_monthly_check();
revoke select (brand_id, service_key, state) on app.brand_service from mkt_definer;
drop policy definer_read_search_services on app.brand_service;
alter table app.site_report drop column source;
