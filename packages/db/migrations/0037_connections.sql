-- Up Migration
-- Milestone 15, publishing (docs/plans/2026-12-11-m15-publishing.md, task 1): a brand's connections to the
-- platforms, and a schema only the connection service's role can read, which holds the platform tokens (encrypted
-- with a key per brand, and that key wrapped by a master key kept in a file on the host, never in the database).
-- New objects only. The foreign keys briefly take SHARE ROW EXCLUSIVE on app.brand and auth."user" (a few
-- milliseconds each), so deploy when the platform is idle.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'mkt_connection') then
    create role mkt_connection nologin;
  end if;
end $$;

create schema secrets;
revoke all on schema secrets from public;
grant usage on schema secrets to mkt_connection;
grant usage on schema app to mkt_connection;

create table app.connection (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  platform text not null check (platform in ('instagram','facebook','linkedin','youtube')),
  mode text not null check (mode in ('real','standin')),
  account_id text not null check (char_length(account_id) between 1 and 200),
  account_name text not null check (char_length(account_name) between 1 and 200),
  scopes text[] not null default '{}',
  status text not null default 'connected' check (status in ('connected','needs_reconnect','revoked')),
  status_reason text check (char_length(status_reason) <= 300),
  -- Switched on by the platform owner with a second factor. Off by default: a real connection sends nothing until then.
  live boolean not null default false,
  expires_at timestamptz,
  refresh_after timestamptz,
  connected_by uuid references auth."user" (id),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id)
);
-- A brand has one connection per platform that is not revoked (a revoked one stays as history).
create unique index connection_one_per_platform on app.connection (brand_id, platform) where status <> 'revoked';

-- The data key of a brand (wrapped by the master key), each connection's tokens (AES-256-GCM under that key) and the
-- connect attempts in flight (the PKCE verifier is encrypted too).
create table secrets.data_key (
  brand_id uuid primary key,
  wrapped_key bytea not null,
  key_version integer not null default 1,
  foreign key (brand_id) references app.brand (id)
);
create table secrets.connection_token (
  connection_id uuid primary key,
  brand_id uuid not null,
  ciphertext bytea not null,
  nonce bytea not null,
  key_version integer not null,
  updated_at timestamptz not null default now(),
  foreign key (brand_id, connection_id) references app.connection (brand_id, id)
);
create table secrets.connect_attempt (
  state_hash bytea primary key,
  brand_id uuid not null,
  user_id uuid not null references auth."user" (id),
  platform text not null check (platform in ('instagram','facebook','linkedin','youtube')),
  verifier_ct bytea not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  foreign key (brand_id) references app.brand (id)
);

do $$
declare t text;
begin
  foreach t in array array['app.connection','secrets.data_key','secrets.connection_token','secrets.connect_attempt']
  loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format(
      'create policy brand_isolation on %s using (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid) with check (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid)',
      t);
  end loop;
end $$;

-- The core reads connections and changes only their state (it never creates one and never sees a token); the
-- connection service creates and changes them. Nothing is ever deleted.
grant select on app.connection to mkt_app, mkt_readonly, mkt_connection;
grant update (status, status_reason, live, expires_at, refresh_after, updated_at) on app.connection to mkt_app, mkt_connection;
grant insert on app.connection to mkt_connection;
grant select, insert, update, delete on secrets.data_key, secrets.connection_token, secrets.connect_attempt to mkt_connection;

-- The connection service's refresh poller has no brand context: a definer function returns only the ids of brands
-- with a real connection whose refresh time has come, and changes nothing (as 0017, 0033 and 0035).
create policy definer_read_connection on app.connection for select to mkt_definer using (true);
grant select on app.connection to mkt_definer;
grant create on schema app to mkt_definer;

create function app.brands_with_connection_refresh_due() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$ select distinct brand_id from app.connection
       where status = 'connected' and mode = 'real' and refresh_after is not null and refresh_after <= now() $$;
alter function app.brands_with_connection_refresh_due() owner to mkt_definer;
revoke all on function app.brands_with_connection_refresh_due() from public;
grant execute on function app.brands_with_connection_refresh_due() to mkt_connection;

revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.brands_with_connection_refresh_due();
drop policy definer_read_connection on app.connection;
revoke select on app.connection from mkt_definer;
drop table secrets.connect_attempt, secrets.connection_token, secrets.data_key;
drop table app.connection;
revoke usage on schema app from mkt_connection;
drop schema secrets;
