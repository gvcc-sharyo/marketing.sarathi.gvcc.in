-- Up Migration
-- A post's own video (docs/superpowers/specs/2026-12-14-own-picture-or-video-design.md): the owner's file, kept as it
-- came (MP4, MOV or WebM, up to 100 MB, never re-encoded), once per brand by the hash of its bytes. A version of a post
-- names it in its provenance (`visual.videoSha256`). One new table; nothing existing is altered.

create table app.post_video (
  brand_id uuid not null references app.brand (id),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  media_type text not null check (media_type in ('video/mp4', 'video/quicktime', 'video/webm')),
  byte_length bigint not null check (byte_length between 1 and 104857600),
  bytes bytea not null,
  created_at timestamptz not null default now(),
  primary key (brand_id, sha256),
  check (byte_length = octet_length(bytes))
);

alter table app.post_video enable row level security;
alter table app.post_video force row level security;
create policy brand_isolation on app.post_video
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);

-- Written once, never changed or deleted by the app.
grant select, insert on app.post_video to mkt_app;
grant select on app.post_video to mkt_readonly;

-- Down Migration
drop table app.post_video;
