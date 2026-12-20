-- Up Migration
-- What a customer asked the trend agent for (ideas, a video script, a picture post or ad words) and what it wrote. One
-- row per ask: it is "working" while the job runs, then "ready" with the result or "failed" with the reason in plain
-- words. A customer may save one to find it again. Nothing here is posted or paid for.
create table app.idea (
  id          uuid primary key default gen_random_uuid(),
  brand_id    uuid not null references app.brand (id),
  kind        text not null check (kind in ('ideas', 'video_script', 'picture_post', 'ad_words')),
  request     text not null check (char_length(request) between 3 and 500),
  place       text check (place is null or char_length(place) <= 40),
  seconds     integer check (seconds is null or seconds in (15, 30, 60)),
  source      text not null default 'customer' check (source in ('customer', 'weekly')),
  state       text not null default 'working' check (state in ('working', 'ready', 'failed')),
  run_id      uuid,
  result      jsonb,
  failure     text check (failure is null or char_length(failure) <= 300),
  saved       boolean not null default false,
  created_at  timestamptz not null default now(),
  finished_at timestamptz,
  unique (brand_id, id),
  check ((state = 'ready') = (result is not null))
);
create index idea_brand_created_idx on app.idea (brand_id, created_at desc);
create index idea_run_idx on app.idea (brand_id, run_id);
alter table app.idea enable row level security;
alter table app.idea force row level security;
create policy brand_isolation on app.idea
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);
grant select, insert, update on app.idea to mkt_app;
grant select on app.idea to mkt_readonly;

-- Down Migration
drop table app.idea;
