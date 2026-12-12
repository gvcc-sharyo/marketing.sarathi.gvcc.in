-- Up Migration
-- Milestone 15, publishing (docs/plans/2026-12-11-m15-publishing.md, task 3): the brand's market, compliance profile
-- versions (content guidelines 15), the right to use a photo recorded per photo, and the domains a post's links may
-- point to. Alters app.brand and app.brand_photo (constant defaults and nullable columns, so no rewrite), brief locks:
-- deploy when idle, as 0035 to 0038.

alter table app.brand add column market text not null default 'IN' check (market ~ '^[A-Z]{2}$');

create table app.compliance_profile_version (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  market text not null check (market ~ '^[A-Z]{2}$'),
  channel text not null check (channel ~ '^[a-z]{2,30}$'),
  content_type text not null check (content_type ~ '^[a-z_]{2,40}$'),
  version integer not null check (version >= 1),
  rules jsonb not null,
  sources jsonb not null default '[]'::jsonb,
  review_date date not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'expired', 'superseded')),
  drafted_by_kind text not null default 'user' check (drafted_by_kind in ('user', 'agent', 'system')),
  drafted_by uuid,
  approved_by uuid references auth."user" (id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (brand_id, id),
  unique (brand_id, market, channel, content_type, version),
  foreign key (brand_id) references app.brand (id),
  check (status <> 'approved' or (approved_by is not null and approved_at is not null))
);
-- One approved profile per market, channel and content type.
create unique index compliance_one_approved on app.compliance_profile_version (brand_id, market, channel, content_type)
  where status = 'approved';

-- A profile's rules never change once it has been approved: a change is a new version (guidelines 15.2).
create function app.compliance_rules_guard() returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if old.status <> 'draft' and new.rules is distinct from old.rules then
    raise exception 'the rules of an approved profile cannot change; make a new version' using errcode = '23514';
  end if;
  if new.market is distinct from old.market or new.channel is distinct from old.channel
     or new.content_type is distinct from old.content_type or new.version is distinct from old.version then
    raise exception 'a profile version keeps its market, channel, type and number' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger compliance_rules_guard before update on app.compliance_profile_version
  for each row execute function app.compliance_rules_guard();

create table app.approved_domain (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  domain text not null check (
    char_length(domain) between 4 and 253 and domain = lower(domain)
    and domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  added_by uuid references auth."user" (id),
  added_at timestamptz not null default now(),
  unique (brand_id, id),
  unique (brand_id, domain),
  foreign key (brand_id) references app.brand (id)
);

do $$
declare t text;
begin
  foreach t in array array['compliance_profile_version', 'approved_domain']
  loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format(
      'create policy brand_isolation on app.%I using (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid) with check (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid)',
      t);
  end loop;
end $$;

grant select, insert on app.compliance_profile_version to mkt_app;
grant update (rules, sources, review_date, status, approved_by, approved_at) on app.compliance_profile_version to mkt_app;
grant select, insert, delete on app.approved_domain to mkt_app;
grant select on app.compliance_profile_version, app.approved_domain to mkt_readonly;

-- The owner's record that a photo is the brand's own and that anyone identifiable in it agreed (plan O5).
alter table app.brand_photo
  add column rights_confirmed_at timestamptz,
  add column rights_confirmed_by uuid references auth."user" (id),
  add column people_shown boolean,
  add column consent_note text check (char_length(consent_note) <= 500),
  add constraint brand_photo_consent_note check (
    rights_confirmed_at is null or people_shown is not true or (consent_note is not null and consent_note <> ''));
grant update (rights_confirmed_at, rights_confirmed_by, people_shown, consent_note) on app.brand_photo to mkt_app;

-- Down Migration
revoke update (rights_confirmed_at, rights_confirmed_by, people_shown, consent_note) on app.brand_photo from mkt_app;
alter table app.brand_photo
  drop constraint brand_photo_consent_note,
  drop column consent_note, drop column people_shown, drop column rights_confirmed_by, drop column rights_confirmed_at;
drop table app.approved_domain;
drop table app.compliance_profile_version;
drop function app.compliance_rules_guard();
alter table app.brand drop column market;
