-- Up Migration
-- Shop and checkout (docs/superpowers/plans/2026-12-17-shop-and-checkout.md).
-- 1. Prices live on the catalogue rows (set by the platform owner; sample figures until the owner approves a price list).
-- 2. app.platform_setting: values the owner changes without a deploy (GST rate, GSTIN, invoice prefix).
-- 3. app.checkout_order, app.checkout_order_line, app.payment: what a customer chose, what they paid, brand-isolated.
-- 4. app.invoice_counter: one gapless sequence per financial year (assigned in the same transaction that marks an order paid).
-- 5. app.order_brand_for_provider_order: the payment provider's webhook knows only its own order id, so a definer
--    function names the brand (and nothing else) for it.

alter table app.service
  add column price_inr_micros bigint check (price_inr_micros is null or price_inr_micros >= 0),
  add column price_usd_micros bigint check (price_usd_micros is null or price_usd_micros >= 0);
update app.service set price_inr_micros = case key
  when 'seo' then 6000000000 when 'geo' then 5000000000 when 'aeo' then 4000000000
  when 'meta' then 3500000000 when 'google' then 3500000000 when 'linkedin' then 3500000000 when 'x' then 3500000000
  when 'content' then 6000000000 end;

create table app.platform_setting (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
insert into app.platform_setting (key, value) values
  ('gst_percent', '18'),
  ('gstin', '29AAJCG5930D1ZK'),
  ('invoice_prefix', 'INV');
grant select on app.platform_setting to mkt_app, mkt_readonly;

create table app.checkout_order (
  id                  uuid primary key default gen_random_uuid(),
  brand_id            uuid not null references app.brand (id),
  state               text not null default 'created' check (state in ('created', 'paid')),
  selection           jsonb not null,
  subtotal_inr_micros bigint not null check (subtotal_inr_micros > 0),
  gst_percent         int    not null check (gst_percent between 0 and 100),
  gst_inr_micros      bigint not null check (gst_inr_micros >= 0),
  total_inr_micros    bigint not null check (total_inr_micros > 0),
  provider            text   not null check (provider in ('razorpay', 'stand_in')),
  provider_order_id   text   not null unique,
  created_by          uuid   not null,
  created_at          timestamptz not null default now(),
  paid_at             timestamptz,
  invoice_no          text unique,
  period_start        date,
  period_end          date,
  unique (brand_id, id)
);
create table app.checkout_order_line (
  id               uuid primary key default gen_random_uuid(),
  brand_id         uuid not null,
  order_id         uuid not null,
  service_key      text not null references app.service (key),
  label            text not null,
  amount_inr_micros bigint not null check (amount_inr_micros >= 0),
  foreign key (brand_id, order_id) references app.checkout_order (brand_id, id),
  unique (brand_id, id)
);
create table app.payment (
  id                  uuid primary key default gen_random_uuid(),
  brand_id            uuid not null,
  order_id            uuid not null,
  provider_payment_id text not null unique,
  amount_inr_micros   bigint not null check (amount_inr_micros > 0),
  method              text,
  created_at          timestamptz not null default now(),
  foreign key (brand_id, order_id) references app.checkout_order (brand_id, id),
  unique (brand_id, id)
);
alter table app.checkout_order      enable row level security;
alter table app.checkout_order      force row level security;
alter table app.checkout_order_line enable row level security;
alter table app.checkout_order_line force row level security;
alter table app.payment             enable row level security;
alter table app.payment             force row level security;
create policy brand_isolation on app.checkout_order
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
create policy brand_isolation on app.checkout_order_line
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
create policy brand_isolation on app.payment
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update on app.checkout_order to mkt_app;
grant select, insert on app.checkout_order_line, app.payment to mkt_app;
grant select on app.checkout_order, app.checkout_order_line, app.payment to mkt_readonly;

create table app.invoice_counter (
  fy   text primary key,
  last int  not null check (last > 0)
);
grant select, insert, update on app.invoice_counter to mkt_app;
grant select on app.invoice_counter to mkt_readonly;

grant create on schema app to mkt_definer;
create function app.order_brand_for_provider_order(p_provider_order_id text) returns uuid
language sql stable security definer set search_path = pg_catalog, app
as $$
  select o.brand_id from app.checkout_order o where o.provider_order_id = p_provider_order_id
$$;
alter function app.order_brand_for_provider_order(text) owner to mkt_definer;
revoke all on function app.order_brand_for_provider_order(text) from public;
grant execute on function app.order_brand_for_provider_order(text) to mkt_app;
revoke create on schema app from mkt_definer;
-- the definer reads the order table past its row policy, for this one lookup
create policy definer_order_lookup on app.checkout_order for select to mkt_definer using (true);
grant select on app.checkout_order to mkt_definer;

-- Down Migration
drop function app.order_brand_for_provider_order(text);
drop table app.invoice_counter;
drop table app.payment;
drop table app.checkout_order_line;
drop table app.checkout_order;
drop table app.platform_setting;
alter table app.service drop column price_usd_micros, drop column price_inr_micros;
