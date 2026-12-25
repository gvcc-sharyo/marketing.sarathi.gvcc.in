-- Up Migration
-- Connected accounts (docs/mockups/c-connect.html). Nothing is sent to a platform yet (owner decision 2026-12-13:
-- posting is by hand), so a customer records which account is theirs for each platform they bought: its handle,
-- an address to the page, and for ads the ad account. One row per brand and platform; the agents and the person who
-- posts by hand read it, and removing it is "disconnect".
create table app.account_link (
  id         uuid primary key default gen_random_uuid(),
  brand_id   uuid not null references app.brand (id),
  platform   text not null check (platform in ('meta', 'google', 'linkedin', 'x')),
  handle     text not null check (char_length(handle) between 1 and 200),
  url        text check (url is null or char_length(url) <= 300),
  ad_account text check (ad_account is null or char_length(ad_account) <= 200),
  added_by   uuid not null references auth."user" (id),
  added_at   timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, platform),
  unique (brand_id, id)
);
alter table app.account_link enable row level security;
alter table app.account_link force row level security;
create policy brand_isolation on app.account_link
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update, delete on app.account_link to mkt_app;
grant select on app.account_link to mkt_readonly;

-- Down Migration
drop table app.account_link;
