-- Up Migration
-- Answers for AI search (Phase 6, step 6b). Once a month the answers agent writes a few answer-style items and a short
-- list of things the customer can do by hand, from the business's confirmed facts and its latest monthly website report.
-- 1. app.aeo_batch: one row per month's run for a business. It is "working" while the job runs, then "ready" with what
--    was stored (the items are ordinary content items of kind answer_page, waiting for approval; this row names them
--    and keeps the things to do and the questions about missing facts) or "failed" with the reason in plain words. A
--    ready row never changes. Nothing here is posted, paid for or sent anywhere.
-- 2. Which businesses get one is derived, not stored: a customer business that is not closed or being closed and has
--    the AEO service set up or working. The tick has no brand to isolate by, so it asks a definer function, as
--    brands_with_monthly_check does; the definer may read only the AEO rows of app.brand_service (added to the SEO
--    and GEO rows it already reads).
create table app.aeo_batch (
  id          uuid primary key default gen_random_uuid(),
  brand_id    uuid not null references app.brand (id),
  -- The first day of the month in India that this batch is for.
  month       date not null check (extract(day from month) = 1),
  report_id   uuid not null,
  state       text not null default 'working' check (state in ('working', 'ready', 'failed')),
  run_id      uuid,
  result      jsonb,
  failure     text check (failure is null or char_length(failure) <= 300),
  created_at  timestamptz not null default now(),
  finished_at timestamptz,
  unique (brand_id, id),
  foreign key (brand_id, report_id) references app.site_report (brand_id, id),
  check ((state = 'ready') = (result is not null))
);
create index aeo_batch_brand_month_idx on app.aeo_batch (brand_id, month desc, created_at desc);
create index aeo_batch_run_idx on app.aeo_batch (brand_id, run_id);
alter table app.aeo_batch enable row level security;
alter table app.aeo_batch force row level security;
create policy brand_isolation on app.aeo_batch
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update on app.aeo_batch to mkt_app;
grant select on app.aeo_batch to mkt_readonly;

grant create on schema app to mkt_definer;

create policy definer_read_aeo_service on app.brand_service for select to mkt_definer
  using (service_key = 'aeo');

create function app.brands_with_aeo() returns setof uuid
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
alter function app.brands_with_aeo() owner to mkt_definer;
revoke all on function app.brands_with_aeo() from public;
grant execute on function app.brands_with_aeo() to mkt_app;

revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.brands_with_aeo();
drop policy definer_read_aeo_service on app.brand_service;
drop table app.aeo_batch;
