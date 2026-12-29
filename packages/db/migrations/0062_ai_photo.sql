-- Up Migration
-- A photo made with AI: a third way of making a picture post. A yes leaves the estimate "approved"; the worker (which
-- holds the provider's key) claims it, hands the photo back, and the post is made then. No new table: the request is
-- the estimate.
alter table app.estimate drop constraint estimate_method_check;
alter table app.estimate add constraint estimate_method_check check (method in ('ai_video', 'canva', 'photo'));
alter table app.estimate
  add column photo_claimed_at timestamptz,
  add column photo_queued_at timestamptz,
  add column photo_tries smallint not null default 0 check (photo_tries between 0 and 10);

-- The worker's poller has no brand context: a definer function returns only the ids of brands with a photo waiting
-- (as 0035).
create policy definer_read_estimate on app.estimate for select to mkt_definer using (true);
grant select on app.estimate to mkt_definer;
grant create on schema app to mkt_definer;

create function app.brands_with_ai_photos() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$ select distinct brand_id from app.estimate
       where method = 'photo' and state = 'approved' and make_error is null $$;
alter function app.brands_with_ai_photos() owner to mkt_definer;
revoke all on function app.brands_with_ai_photos() from public;
grant execute on function app.brands_with_ai_photos() to mkt_app;

revoke create on schema app from mkt_definer;

-- Down Migration
-- Refused while a photo estimate exists (the old check does not allow it).
drop function app.brands_with_ai_photos();
drop policy definer_read_estimate on app.estimate;
revoke select on app.estimate from mkt_definer;
alter table app.estimate drop column photo_tries, drop column photo_claimed_at, drop column photo_queued_at;
alter table app.estimate drop constraint estimate_method_check;
alter table app.estimate add constraint estimate_method_check check (method in ('ai_video', 'canva'));
