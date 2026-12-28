-- Up Migration
-- Scheduled work that costs AI money stops when the paid month ends (ruling R249). There is no recurring billing:
-- a customer who does not pay for the next month has stopped. A service with no period_end was set up by the
-- platform owner and is not paid month by month, so it carries on. The month is judged by the date in India.
-- Only the three functions change: nothing is stored, and paying again starts the work again.
grant create on schema app to mkt_definer;
grant select (period_end) on app.brand_service to mkt_definer;
create policy definer_read_services on app.brand_service for select to mkt_definer using (true);

create or replace function app.brands_with_monthly_check() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id from app.brand b
   where b.kind = 'customer' and b.status not in ('closed', 'offboarding')
     and exists (
       select 1 from app.brand_service s
        where s.brand_id = b.id and s.service_key in ('seo', 'geo') and s.state in ('setting_up', 'working')
          and (s.period_end is null or s.period_end >= (now() at time zone 'Asia/Kolkata')::date)
     )
   order by b.created_at, b.id
$$;

create or replace function app.brands_with_aeo() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id from app.brand b
   where b.kind = 'customer' and b.status not in ('closed', 'offboarding')
     and exists (
       select 1 from app.brand_service s
        where s.brand_id = b.id and s.service_key = 'aeo' and s.state in ('setting_up', 'working')
          and (s.period_end is null or s.period_end >= (now() at time zone 'Asia/Kolkata')::date)
     )
   order by b.created_at, b.id
$$;

-- Weekly planning and ideas belong to no single service: they stop only when the business has bought services and
-- none of them is still running or in a paid month.
create or replace function app.brands_with_auto_plan() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id from app.brand b
   where b.auto_plan and b.status <> 'closed' and b.kind = 'customer'
     and (
       not exists (select 1 from app.brand_service s where s.brand_id = b.id)
       or exists (
         select 1 from app.brand_service s
          where s.brand_id = b.id and s.state <> 'ended'
            and (s.period_end is null or s.period_end >= (now() at time zone 'Asia/Kolkata')::date)
       )
     )
   order by b.created_at, b.id
$$;

revoke create on schema app from mkt_definer;

-- Down Migration
grant create on schema app to mkt_definer;
create or replace function app.brands_with_monthly_check() returns setof uuid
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
create or replace function app.brands_with_aeo() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id from app.brand b
   where b.kind = 'customer' and b.status not in ('closed', 'offboarding')
     and exists (
       select 1 from app.brand_service s
        where s.brand_id = b.id and s.service_key = 'aeo' and s.state in ('setting_up', 'working')
     )
   order by b.created_at, b.id
$$;
create or replace function app.brands_with_auto_plan() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$ select id from app.brand where auto_plan and status <> 'closed' and kind = 'customer' order by created_at, id $$;
revoke create on schema app from mkt_definer;
drop policy definer_read_services on app.brand_service;
revoke select (period_end) on app.brand_service from mkt_definer;
