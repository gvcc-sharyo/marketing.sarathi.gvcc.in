-- Up Migration
-- Milestone 15, publishing (docs/plans/2026-12-11-m15-publishing.md, task 2): the outbox grows into the record of a
-- publication (the frozen send, its attempts, the platform's post id), a scheduled post can be taken back, and a brand
-- gets a posting time, a late limit and an optional post link. Brief locks on app.brand and app.outbox_action (both
-- altered with constant defaults or nullable columns, so no rewrite): deploy when no job or approval request is open.

-- 1. The outbox action.
alter table app.outbox_action
  add column platform text,
  add column connection_id uuid,
  add column command jsonb,
  add column scheduled_at timestamptz,
  add column attempts smallint not null default 0,
  add column next_attempt_at timestamptz,
  add column hold_reason text,
  add column cancelled_at timestamptz,
  add column cancel_reason text,
  add column submitted_at timestamptz,
  add column finished_at timestamptz,
  add column failure text,
  add column platform_post_id text,
  add column platform_post_url text;

alter table app.outbox_action drop constraint outbox_action_kind_check;
alter table app.outbox_action add constraint outbox_action_kind_check check (kind in ('none', 'publish'));
alter table app.outbox_action add constraint outbox_action_publish_shape
  check (kind <> 'publish' or (platform is not null and command is not null and scheduled_at is not null and content_version_id is not null and approval_id is not null));
alter table app.outbox_action add constraint outbox_action_connection_fk foreign key (brand_id, connection_id) references app.connection (brand_id, id);

-- One live publish action per version: a version is sent once. A cancelled or failed one stays beside a new one.
create unique index outbox_one_live_publish on app.outbox_action (brand_id, content_version_id)
  where kind = 'publish' and cancelled_at is null and state in ('pending', 'submitted', 'unknown');
create index outbox_due on app.outbox_action (scheduled_at)
  where kind = 'publish' and state = 'pending' and cancelled_at is null;
create index outbox_unknown on app.outbox_action (next_attempt_at)
  where kind = 'publish' and state = 'unknown';

-- Nothing in the outbox is ever deleted.
revoke delete on app.outbox_action from mkt_app;
grant select on app.outbox_action to mkt_connection;

-- The frozen send never changes (R147): what the approver saw is what is sent. The one allowed edit is a change of day,
-- which rewrites scheduled_at (a column of its own) and the nominal day inside the command.
create function app.outbox_action_freeze() returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if old.command is not null
     and (new.command is null or (new.command - 'scheduledAt' - 'approvedDay') is distinct from (old.command - 'scheduledAt' - 'approvedDay')) then
    raise exception 'the frozen send of an action cannot change' using errcode = '23514';
  end if;
  if new.idempotency_key is distinct from old.idempotency_key
     or new.content_version_id is distinct from old.content_version_id
     or new.approval_id is distinct from old.approval_id
     or new.kind is distinct from old.kind
     or (old.platform is not null and new.platform is distinct from old.platform) then
    raise exception 'the identity of an action cannot change' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger outbox_action_freeze before update on app.outbox_action
  for each row execute function app.outbox_action_freeze();

-- 2. The attempts to send (or to find, or the shadow record of what would have been sent), settled by hand, and the
-- publication itself.
create table app.action_attempt (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  action_id uuid not null,
  number smallint not null check (number >= 1),
  kind text not null check (kind in ('send', 'find', 'shadow')),
  request_hash text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text,
  detail jsonb,
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id),
  foreign key (brand_id, action_id) references app.outbox_action (brand_id, id)
);
-- A shadow record is written once per action.
create unique index action_attempt_one_shadow on app.action_attempt (brand_id, action_id) where kind = 'shadow';
create index action_attempt_action on app.action_attempt (brand_id, action_id, number);

create table app.manual_resolution (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  action_id uuid not null,
  decided_by uuid not null references auth."user" (id),
  outcome text not null check (outcome in ('posted', 'not_posted')),
  note text check (char_length(note) <= 500),
  at timestamptz not null default now(),
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id),
  foreign key (brand_id, action_id) references app.outbox_action (brand_id, id)
);

create table app.publication (
  brand_id uuid not null,
  version_id uuid not null,
  action_id uuid not null,
  platform text not null,
  platform_post_id text not null,
  url text,
  stand_in boolean not null default false,
  published_at timestamptz not null default now(),
  profile_version_id uuid,
  facts jsonb,
  primary key (brand_id, version_id),
  foreign key (brand_id) references app.brand (id),
  foreign key (brand_id, version_id) references app.content_version (brand_id, id),
  foreign key (brand_id, action_id) references app.outbox_action (brand_id, id)
);

-- The picture sent to a platform, stored once per brand by the hash of its bytes.
create table app.post_media (
  brand_id uuid not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime text not null check (mime in ('image/png', 'image/jpeg')),
  bytes bytea not null,
  width integer not null check (width between 1 and 10000),
  height integer not null check (height between 1 and 10000),
  created_at timestamptz not null default now(),
  primary key (brand_id, sha256),
  foreign key (brand_id) references app.brand (id),
  check (octet_length(bytes) between 1 and 8388608)
);

do $$
declare t text;
begin
  foreach t in array array['action_attempt', 'manual_resolution', 'publication', 'post_media']
  loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format(
      'create policy brand_isolation on app.%I using (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid) with check (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid)',
      t);
  end loop;
end $$;

grant select, insert on app.action_attempt, app.manual_resolution, app.publication, app.post_media to mkt_app;
grant update (finished_at, outcome, detail) on app.action_attempt to mkt_app;
grant select on app.action_attempt, app.manual_resolution, app.publication, app.post_media to mkt_readonly;
grant select on app.post_media to mkt_connection;

-- 3. The posting time, the late limit and the optional post link of a brand (guidelines 14.1; plan O2, O7).
alter table app.brand
  add column post_time time not null default '10:00',
  add column late_limit_minutes integer not null default 360 check (late_limit_minutes between 15 and 1440),
  add column post_link text check (char_length(post_link) <= 500);

-- 4. A post that was scheduled and never sent can be taken back.
insert into app.version_state_transition (from_state, to_state) values ('scheduled', 'superseded');

-- Down Migration
delete from app.version_state_transition where from_state = 'scheduled' and to_state = 'superseded';
alter table app.brand drop column post_link, drop column late_limit_minutes, drop column post_time;
drop table app.post_media, app.publication, app.manual_resolution, app.action_attempt;
drop trigger outbox_action_freeze on app.outbox_action;
drop function app.outbox_action_freeze();
revoke select on app.outbox_action from mkt_connection;
grant delete on app.outbox_action to mkt_app;
drop index app.outbox_unknown;
drop index app.outbox_due;
drop index app.outbox_one_live_publish;
-- The table is under forced row security, so the delete runs once per brand, in that brand's context.
do $$
declare b record;
begin
  for b in select id from app.brand loop
    perform set_config('app.brand_id', b.id::text, true);
    delete from app.outbox_action where brand_id = b.id and kind = 'publish';
  end loop;
  perform set_config('app.brand_id', '', true);
end $$;
alter table app.outbox_action drop constraint outbox_action_connection_fk;
alter table app.outbox_action drop constraint outbox_action_publish_shape;
alter table app.outbox_action drop constraint outbox_action_kind_check;
alter table app.outbox_action add constraint outbox_action_kind_check check (kind in ('none'));
alter table app.outbox_action
  drop column platform_post_url, drop column platform_post_id, drop column failure, drop column finished_at,
  drop column submitted_at, drop column cancel_reason, drop column cancelled_at, drop column hold_reason,
  drop column next_attempt_at, drop column attempts, drop column scheduled_at, drop column command,
  drop column connection_id, drop column platform;
