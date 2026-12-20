-- Up Migration
-- What making something costs, put to the customer before anything is made, and a suggestion to move ad money between
-- platforms. Both wait for a yes from a person who may approve budgets; nothing here spends money (an approved estimate
-- is charged when the work is made, by the ledger in app.spend_entry).
create table app.estimate (
  id                uuid primary key default gen_random_uuid(),
  brand_id          uuid not null references app.brand (id),
  idea_id           uuid,
  method            text not null check (method in ('ai_video', 'canva')),
  tool              text not null check (tool in ('runway', 'canva')),
  title             text not null check (char_length(title) between 1 and 200),
  detail            text not null check (char_length(detail) between 1 and 500),
  amount_inr_micros bigint not null check (amount_inr_micros > 0),
  state             text not null default 'waiting' check (state in ('waiting', 'approved', 'declined')),
  asked_by          uuid references auth."user" (id),
  decided_by        uuid references auth."user" (id),
  decided_at        timestamptz,
  created_at        timestamptz not null default now(),
  unique (brand_id, id),
  foreign key (brand_id, idea_id) references app.idea (brand_id, id),
  check ((state = 'waiting') = (decided_at is null))
);
create index estimate_brand_idx on app.estimate (brand_id, state, created_at desc);
create index estimate_idea_idx on app.estimate (brand_id, idea_id, created_at desc);
alter table app.estimate enable row level security;
alter table app.estimate force row level security;
create policy brand_isolation on app.estimate
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update on app.estimate to mkt_app;
grant select on app.estimate to mkt_readonly;

-- "Move Rs 1,000 of ad cap from one platform to another": written by whatever reads how the ads are doing, decided by
-- the customer. Approving changes the two monthly caps (app.ad_cap); declining changes nothing.
create table app.cap_suggestion (
  id            uuid primary key default gen_random_uuid(),
  brand_id      uuid not null references app.brand (id),
  from_platform text not null check (from_platform in ('meta', 'google', 'linkedin', 'x')),
  to_platform   text not null check (to_platform in ('meta', 'google', 'linkedin', 'x')),
  amount_inr    integer not null check (amount_inr between 1 and 100000000),
  reason        text not null check (char_length(reason) between 1 and 400),
  state         text not null default 'waiting' check (state in ('waiting', 'approved', 'declined')),
  decided_by    uuid references auth."user" (id),
  decided_at    timestamptz,
  created_at    timestamptz not null default now(),
  unique (brand_id, id),
  check (from_platform <> to_platform),
  check ((state = 'waiting') = (decided_at is null))
);
create index cap_suggestion_brand_idx on app.cap_suggestion (brand_id, state, created_at desc);
alter table app.cap_suggestion enable row level security;
alter table app.cap_suggestion force row level security;
create policy brand_isolation on app.cap_suggestion
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update on app.cap_suggestion to mkt_app;
grant select on app.cap_suggestion to mkt_readonly;

-- The ideas the weekly tick wrote that the customer has not opened yet are listed in "Needs you".
alter table app.idea add column seen_at timestamptz;

-- Down Migration
alter table app.idea drop column seen_at;
drop table app.cap_suggestion;
drop table app.estimate;
