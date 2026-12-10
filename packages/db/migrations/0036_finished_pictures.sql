-- Up Migration
-- Finished pictures: a picture the owner made elsewhere (for example in Canva) with its words already in it, used
-- for a post exactly as it is. It lives in the brand's library beside the photos, as a kind of its own: the
-- copywriter's photo choice never sees it. It may be up to 3 MB (a photo stays at 1.5 MB); the owner's description
-- is required (it is the picture's alt text); the post it is for is an optional note in `subject`.
-- Alters app.brand_photo only (a table of the photo work, written by the Photos screen): the column has a constant
-- default, so no rewrite, and the checks run over a few rows. Deploy when idle, as 0035.

alter table app.brand_photo add column kind text not null default 'photo' check (kind in ('photo', 'finished'));

-- The two table checks of 0035 that name the size and the words are replaced by ones that know the kind.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'app.brand_photo'::regclass and contype = 'c'
       and (pg_get_constraintdef(oid) like '%size_bytes <= 1572864%'
            or pg_get_constraintdef(oid) like '%status <> ''active''%')
  loop
    execute format('alter table app.brand_photo drop constraint %I', c.conname);
  end loop;
end $$;

alter table app.brand_photo
  add constraint brand_photo_size check (size_bytes > 0 and size_bytes <= case when kind = 'finished' then 3145728 else 1572864 end),
  add constraint brand_photo_active_words check (status <> 'active' or (alt <> '' and (kind = 'finished' or subject <> ''))),
  -- A finished picture is only ever uploaded by the owner: never found on a website, never waiting as a candidate.
  add constraint brand_photo_finished_uploaded check (kind = 'photo' or (source = 'uploaded' and status <> 'candidate'));

-- The picture drawn for a post may now hold a finished picture of up to 3 MB (4 MB once encoded).
alter table app.post_picture drop constraint post_picture_svg_check;
alter table app.post_picture add constraint post_picture_svg_check check (char_length(svg) between 1 and 4400000);

-- Down Migration
alter table app.brand_photo disable trigger brand_photo_delete_guard;
-- The table is under forced row security, so the delete runs once per brand, in that brand's context.
do $$
declare b record;
begin
  for b in select id from app.brand loop
    perform set_config('app.brand_id', b.id::text, true);
    delete from app.brand_photo where brand_id = b.id and kind = 'finished';
  end loop;
  perform set_config('app.brand_id', '', true);
end $$;
-- Pictures drawn on a finished picture are the only ones over the old limit (and have no use without it).
do $$
declare b record;
begin
  for b in select id from app.brand loop
    perform set_config('app.brand_id', b.id::text, true);
    delete from app.post_picture where brand_id = b.id and char_length(svg) > 2200000;
  end loop;
  perform set_config('app.brand_id', '', true);
end $$;
alter table app.post_picture drop constraint post_picture_svg_check;
alter table app.post_picture add constraint post_picture_svg_check check (char_length(svg) between 1 and 2200000);
alter table app.brand_photo enable trigger brand_photo_delete_guard;
alter table app.brand_photo
  drop constraint brand_photo_finished_uploaded,
  drop constraint brand_photo_active_words,
  drop constraint brand_photo_size;
alter table app.brand_photo
  add check (size_bytes > 0 and size_bytes <= 1572864),
  add check (status <> 'active' or (subject <> '' and alt <> ''));
alter table app.brand_photo drop column kind;
