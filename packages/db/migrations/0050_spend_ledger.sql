-- Up Migration
-- What has been spent on things that cost extra, as it happens: an AI tool run (Canva, Runway, Higgsfield) or ad
-- spend on a platform. The Spending screen adds these up against the customer's limits. Entries are only ever added:
-- a mistake is answered by a later entry, never an edit. Nothing writes here until AI tools and ads run.
create table app.spend_entry (
  id                 uuid primary key default gen_random_uuid(),
  brand_id           uuid not null references app.brand (id),
  kind               text not null check (kind in ('ai', 'ads')),
  source             text not null,
  amount_inr_micros  bigint not null check (amount_inr_micros >= 0),
  note               text check (note is null or char_length(note) <= 200),
  at                 timestamptz not null default now(),
  unique (brand_id, id),
  check (
    (kind = 'ai' and source in ('canva', 'runway', 'higgsfield'))
    or (kind = 'ads' and source in ('meta', 'google', 'linkedin', 'x'))
  )
);
create index spend_entry_brand_at_idx on app.spend_entry (brand_id, at);
alter table app.spend_entry enable row level security;
alter table app.spend_entry force row level security;
create policy brand_isolation on app.spend_entry
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert on app.spend_entry to mkt_app;
grant select on app.spend_entry to mkt_readonly;

-- A limit alert that was raised, so each one is told once per month (month is YYYY-MM; limit_key is ai, overall or
-- ads-<platform>).
create table app.spend_alert (
  id          uuid primary key default gen_random_uuid(),
  brand_id    uuid not null references app.brand (id),
  month       text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  kind        text not null check (kind in ('at50', 'at80', 'at100', 'early')),
  limit_key   text not null check (limit_key in ('ai', 'overall') or limit_key ~ '^ads-[a-z]+$'),
  created_at  timestamptz not null default now(),
  unique (brand_id, month, kind, limit_key),
  unique (brand_id, id)
);
alter table app.spend_alert enable row level security;
alter table app.spend_alert force row level security;
create policy brand_isolation on app.spend_alert
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert on app.spend_alert to mkt_app;
grant select on app.spend_alert to mkt_readonly;

-- Down Migration
drop table app.spend_alert;
drop table app.spend_entry;
