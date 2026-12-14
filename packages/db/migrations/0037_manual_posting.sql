-- Up Migration
-- Manual posting hand-off (docs/plans/2026-12-13-manual-posting.md): the owner posts an approved post by hand and
-- records it. "Posted" is the existing `published` version state (R167), reached from `approved` by the owner and
-- taken back to `approved` by the owner; the record of who posted it, when and where is a table of its own.
-- One new table and two rows of the transition table: nothing existing is altered. The foreign keys briefly take
-- SHARE ROW EXCLUSIVE on app.brand, app.content_item, app.content_version and auth."user" (milliseconds each), so
-- deploy when the platform is idle.

insert into app.version_state_transition (from_state, to_state) values
  ('approved', 'published'),
  ('published', 'approved');

create table app.manual_post (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  content_item_id uuid not null,
  content_version_id uuid not null,
  -- When the owner says the post went up (not when it was recorded).
  posted_at timestamptz not null,
  -- The address of the live post, when the owner gave it.
  post_link text check (post_link is null or (char_length(post_link) <= 500 and post_link ~ '^https://[^[:space:]]+$')),
  recorded_by uuid not null references auth."user" (id),
  recorded_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth."user" (id),
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id),
  foreign key (brand_id, content_item_id) references app.content_item (brand_id, id),
  foreign key (brand_id, content_version_id) references app.content_version (brand_id, id),
  check ((undone_at is null) = (undone_by is null))
);

-- One live record for a version; a record that was undone stays as history and a later marking is a new row.
create unique index manual_post_one_live on app.manual_post (brand_id, content_version_id) where undone_at is null;
create index manual_post_item on app.manual_post (brand_id, content_item_id, recorded_at);

alter table app.manual_post enable row level security;
alter table app.manual_post force row level security;
create policy brand_isolation on app.manual_post
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);

-- Written once; only the undo may touch it, and only the two undo columns. Never deleted.
grant select, insert on app.manual_post to mkt_app;
grant update (undone_at, undone_by) on app.manual_post to mkt_app;
grant select on app.manual_post to mkt_readonly;

-- An undone record is final: it cannot be undone again or brought back.
create function app.manual_post_update_guard() returns trigger language plpgsql as $$
begin
  if old.undone_at is not null then
    raise exception 'an undone post record cannot be changed';
  end if;
  if new.undone_at is null then
    raise exception 'a post record is only ever undone, never changed';
  end if;
  return new;
end $$;
create trigger manual_post_update_guard before update on app.manual_post
  for each row execute function app.manual_post_update_guard();

-- Down Migration
-- A post marked as posted by hand goes back to approved (the transition still exists while it moves).
-- The table is under forced row security, so the update runs once per brand, in that brand's context.
do $$
declare b record;
begin
  for b in select id from app.brand loop
    perform set_config('app.brand_id', b.id::text, true);
    update app.content_version_state set state = 'approved', updated_at = now()
     where brand_id = b.id and state = 'published';
  end loop;
  perform set_config('app.brand_id', '', true);
end $$;
drop table app.manual_post;
drop function app.manual_post_update_guard();
delete from app.version_state_transition
 where (from_state, to_state) in (('approved', 'published'), ('published', 'approved'));
