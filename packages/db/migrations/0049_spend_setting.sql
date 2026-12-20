-- Up Migration
-- What the customer chose on the Spending screen, one row per business: the AI content limit and the overall limit
-- (the ad limits stay in app.ad_cap), which alerts they want, and what happens when a limit is reached. An empty
-- limit means "as chosen when ordering". The alerts and the choice are kept now; they act once AI tools and ads
-- spend money (they never do yet). New table; nothing existing is altered.
create table app.spend_setting (
  brand_id          uuid primary key references app.brand (id),
  ai_cap_inr        integer check (ai_cap_inr between 0 and 100000000),
  overall_cap_inr   integer check (overall_cap_inr between 0 and 100000000),
  alert_at_50       boolean not null default false,
  alert_at_80       boolean not null default true,
  alert_at_100      boolean not null default true,
  alert_early       boolean not null default true,
  alert_low_credit  boolean not null default true,
  alert_waiting     boolean not null default true,
  on_limit          text not null default 'pause_and_ask' check (on_limit in ('pause_and_ask', 'keep_posting')),
  updated_at        timestamptz not null default now()
);
alter table app.spend_setting enable row level security;
alter table app.spend_setting force row level security;
create policy brand_isolation on app.spend_setting
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update on app.spend_setting to mkt_app;
grant select on app.spend_setting to mkt_readonly;

-- Down Migration
drop table app.spend_setting;
