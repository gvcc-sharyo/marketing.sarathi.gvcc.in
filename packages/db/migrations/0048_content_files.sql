-- Up Migration
-- The customer's Content library (docs/mockups/c-content.html): a file the owner added on purpose is kept with the
-- words it was added with: its name, who confirmed they may use it, and when. The bytes stay where they already are
-- (a picture in app.brand_photo, a video in app.post_video); this table adds only what those two do not hold. A file
-- that was added through a post has no row until the owner removes it, so the library shows every file the brand has.
-- One new table; nothing existing is altered.

create table app.content_file (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null,
  kind text not null check (kind in ('picture', 'video')),
  photo_id uuid,
  video_sha256 text check (video_sha256 ~ '^[0-9a-f]{64}$'),
  title text not null check (char_length(title) between 1 and 120),
  -- The person who added it, having ticked "I have the right to use these files" when adding it, and when. Empty for a file added
  -- through a post before this library existed.
  rights_confirmed_by uuid references auth."user" (id),
  rights_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  -- A removed file is no longer offered for new posts; posts already made keep it.
  removed_at timestamptz,
  unique (brand_id, id),
  foreign key (brand_id) references app.brand (id),
  foreign key (brand_id, photo_id) references app.brand_photo (brand_id, id),
  foreign key (brand_id, video_sha256) references app.post_video (brand_id, sha256),
  check ((kind = 'picture' and photo_id is not null and video_sha256 is null)
      or (kind = 'video' and video_sha256 is not null and photo_id is null)),
  check ((rights_confirmed_by is null) = (rights_confirmed_at is null))
);
create unique index content_file_one_photo on app.content_file (brand_id, photo_id) where photo_id is not null;
create unique index content_file_one_video on app.content_file (brand_id, video_sha256) where video_sha256 is not null;

alter table app.content_file enable row level security;
alter table app.content_file force row level security;
create policy brand_isolation on app.content_file
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);

grant select, insert on app.content_file to mkt_app;
-- Adding the same video again after it was removed turns the row back on, with the new confirmation.
grant update (title, rights_confirmed_by, rights_confirmed_at, removed_at, created_at) on app.content_file to mkt_app;
grant select on app.content_file to mkt_readonly;

-- Down Migration
drop table app.content_file;
