-- Up Migration
-- The monthly cap on ad spend per platform, as the customer sets it. It starts as the cap chosen when ordering (kept
-- on the order) and the customer may change it later; the value here, when there is one, is the one in force. The
-- spending limits screen reads the same row.
create table app.ad_cap (
  id                 uuid primary key default gen_random_uuid(),
  brand_id           uuid not null references app.brand (id),
  platform           text not null check (platform in ('meta', 'google', 'linkedin', 'x')),
  monthly_cap_inr    integer not null check (monthly_cap_inr between 0 and 100000000),
  set_by             uuid not null references auth."user" (id),
  updated_at         timestamptz not null default now(),
  unique (brand_id, platform),
  unique (brand_id, id)
);
alter table app.ad_cap enable row level security;
alter table app.ad_cap force row level security;
create policy brand_isolation on app.ad_cap
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update, delete on app.ad_cap to mkt_app;
grant select on app.ad_cap to mkt_readonly;

-- Down Migration
drop table app.ad_cap;
