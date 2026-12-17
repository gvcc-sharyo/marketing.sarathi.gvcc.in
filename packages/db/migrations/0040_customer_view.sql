-- Up Migration
-- The customer view (docs/superpowers/plans/2026-12-17-customer-view.md, R204 and R205).
-- 1. A self-serve business is a brand with self_serve = true; its customer is a brand_admin (no new role).
-- 2. app.service: the catalogue of what can be bought (read by everyone, changed only by migrations and the owner's back office later).
-- 3. app.brand_service: what one business has bought, brand-isolated. Written by the owner now, by checkout later.
-- Alters app.brand (one column with a default): deploy when idle, as 0032 and 0039.

alter table app.brand add column self_serve boolean not null default false;

create table app.service (
  key   text primary key,
  name  text not null,
  plain text not null,
  sort  int  not null
);
insert into app.service (key, name, plain, sort) values
  ('seo',      'SEO',                 'Gets your website found on search engines.', 1),
  ('geo',      'GEO',                 'Gets your business named in AI answers.', 2),
  ('aeo',      'AEO',                 'Gets your answers chosen by search and AI assistants.', 3),
  ('meta',     'Meta campaigns',      'Facebook and Instagram posts and ads.', 4),
  ('google',   'Google campaigns',    'Google search and display ads.', 5),
  ('linkedin', 'LinkedIn campaigns',  'LinkedIn posts and ads.', 6),
  ('x',        'X campaigns',         'Posts and ads on X.', 7),
  ('content',  'AI content',          'Ideas, scripts, pictures and videos made for you.', 8);
grant select on app.service to mkt_app, mkt_readonly;

create table app.brand_service (
  id                     uuid primary key default gen_random_uuid(),
  brand_id               uuid not null references app.brand (id),
  service_key            text not null references app.service (key),
  state                  text not null default 'setting_up' check (state in ('setting_up', 'working', 'paused', 'ended')),
  period_start           date,
  period_end             date,
  monthly_fee_inr_micros bigint check (monthly_fee_inr_micros is null or monthly_fee_inr_micros >= 0),
  created_at             timestamptz not null default now(),
  unique (brand_id, service_key),
  unique (brand_id, id)
);
alter table app.brand_service enable row level security;
alter table app.brand_service force row level security;
create policy brand_isolation on app.brand_service
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update on app.brand_service to mkt_app;
grant select on app.brand_service to mkt_readonly;

-- The owner's brand list needs to know which businesses are self-serve; like the other owner lists it answers only
-- for a platform owner.
grant create on schema app to mkt_definer;
create function app.self_serve_brand_ids(p_user uuid) returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id from app.brand b
   where b.self_serve and exists (select 1 from app.platform_owner o where o.user_id = p_user)
$$;
alter function app.self_serve_brand_ids(uuid) owner to mkt_definer;
revoke all on function app.self_serve_brand_ids(uuid) from public;
grant execute on function app.self_serve_brand_ids(uuid) to mkt_app;
revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.self_serve_brand_ids(uuid);
drop table app.brand_service;
drop table app.service;
alter table app.brand drop column self_serve;
