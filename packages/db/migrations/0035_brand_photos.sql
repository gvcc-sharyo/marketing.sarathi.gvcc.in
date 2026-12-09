-- Up Migration
-- Photo posts (docs/plans/2026-12-09-photo-posts.md): the brand's photo library and the queue of "add from my
-- website" imports. New tables only: nothing existing is altered, so no lock is taken on a busy table.
-- Photos are stored in the database like brand documents (0023): at most 1.5 MB each, and the core caps the count.

create table app.brand_photo (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  -- A candidate was found on the brand's website and waits for the owner; only an active photo is ever used.
  status text not null check (status in ('candidate','active','retired')),
  bytes bytea not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 1572864),
  mime text not null check (mime in ('image/jpeg','image/png','image/webp')),
  width integer not null check (width between 200 and 8000),
  height integer not null check (height between 200 and 8000),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  title text not null check (char_length(title) between 1 and 120),
  alt text not null check (char_length(alt) <= 300),
  -- The product the photo shows, in the owner's words ("Water Marks Remover 1L").
  subject text not null check (char_length(subject) <= 120),
  source text not null check (source in ('uploaded','imported')),
  source_host text check (char_length(source_host) <= 255),
  source_url text check (char_length(source_url) <= 2000),
  created_by uuid references auth."user" (id),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id),
  check (status <> 'active' or (subject <> '' and alt <> '')),
  check ((source = 'imported') = (source_host is not null))
);

-- The same picture is in a brand's library once (a retired one may be added again).
create unique index brand_photo_one_live on app.brand_photo (brand_id, sha256) where status in ('candidate','active');

create table app.photo_import (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  url text not null check (char_length(url) <= 2000),
  status text not null check (status in ('requested','working','done','failed')),
  message text check (char_length(message) <= 500),
  found integer not null default 0 check (found >= 0),
  requested_by uuid references auth."user" (id),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id)
);
create unique index photo_import_one_open on app.photo_import (brand_id) where status in ('requested','working');

do $$
declare t text;
begin
  foreach t in array array['brand_photo','photo_import']
  loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format(
      'create policy brand_isolation on app.%I using (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid) with check (brand_id = nullif(current_setting(''app.brand_id'', true), '''')::uuid)',
      t);
  end loop;
end $$;

-- The picture, its hash, its size and its brand never change: only its words and its status. A photo that posts
-- were made on is retired, never deleted; only a candidate that nobody confirmed may be deleted.
grant select, insert, delete on app.brand_photo to mkt_app;
grant update (status, title, alt, subject, decided_at) on app.brand_photo to mkt_app;
grant select, insert on app.photo_import to mkt_app;
grant update (status, message, found, claimed_at, finished_at) on app.photo_import to mkt_app;
grant select on app.brand_photo, app.photo_import to mkt_readonly;

create function app.brand_photo_delete_guard() returns trigger language plpgsql as $$
begin
  if old.status <> 'candidate' then
    raise exception 'only a candidate photo can be deleted; retire it instead';
  end if;
  return old;
end $$;
create trigger brand_photo_delete_guard before delete on app.brand_photo
  for each row execute function app.brand_photo_delete_guard();

-- The worker's import poller has no brand context: a definer function returns only the ids of brands with an import
-- waiting (or one whose worker went away more than three minutes ago), and changes nothing (as 0017 and 0033).
create policy definer_read_photo_import on app.photo_import for select to mkt_definer using (true);
grant select on app.photo_import to mkt_definer;
grant create on schema app to mkt_definer;

create function app.brands_with_photo_imports() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$ select distinct brand_id from app.photo_import
       where status = 'requested' or (status = 'working' and claimed_at < now() - interval '3 minutes') $$;
alter function app.brands_with_photo_imports() owner to mkt_definer;
revoke all on function app.brands_with_photo_imports() from public;
grant execute on function app.brands_with_photo_imports() to mkt_app;

revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.brands_with_photo_imports();
drop policy definer_read_photo_import on app.photo_import;
revoke select on app.photo_import from mkt_definer;
drop table app.photo_import;
drop table app.brand_photo;
drop function app.brand_photo_delete_guard();
