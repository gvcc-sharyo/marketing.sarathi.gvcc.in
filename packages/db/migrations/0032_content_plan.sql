-- Up Migration
-- Milestone 13 (spec 5.3): the weekly content plan. One plan per brand and week, with one slot for each post the
-- week calls for. Brand-scoped with the same isolation as migrations 0004 and 0011.

create table app.content_plan (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  week_start date not null,
  created_by_kind app.actor_kind not null,
  created_by_id uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, week_start),
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id)
);

create table app.content_plan_slot (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  plan_id uuid not null,
  channel text not null,
  day date not null,
  theme text not null,
  topic text not null,
  state text not null check (state in ('planned','in_production','awaiting_approval','approved','needs_decision','stopped')),
  reason text,
  attempt integer not null default 0,
  drafts jsonb,
  content_item_id uuid,
  job_id uuid,
  unique (plan_id, channel, day, topic),
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id),
  foreign key (brand_id, plan_id) references app.content_plan (brand_id, id),
  foreign key (brand_id, content_item_id) references app.content_item (brand_id, id),
  foreign key (brand_id, job_id) references app.job_input (brand_id, job_id)
);

-- When on, the weekly tick plans the week without a button press. Off until the owner turns it on.
alter table app.brand add column auto_plan boolean not null default false;

do $$
declare t text;
begin
  foreach t in array array['content_plan','content_plan_slot']
  loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format(
      'create policy brand_isolation on app.%I using (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid) with check (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid)',
      t);
  end loop;
end $$;

-- A plan is written once; a slot moves through its states.
grant select, insert on app.content_plan to mkt_app;
grant select, insert, update on app.content_plan_slot to mkt_app;
grant select on app.content_plan, app.content_plan_slot to mkt_readonly;

-- Down Migration
drop table app.content_plan_slot;
drop table app.content_plan;
alter table app.brand drop column auto_plan;
