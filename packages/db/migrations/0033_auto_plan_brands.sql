-- Up Migration
-- Milestone 13 (spec 5.3): the weekly planning tick has no brand context, so it must first learn which brands have
-- switched "plan every week by itself" on. A definer function returns only brand ids of open brands, and changes
-- nothing (as app.brands_with_open_requests, 0017). app.brand is readable to the definer already (0005).
grant create on schema app to mkt_definer;

create function app.brands_with_auto_plan() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$ select id from app.brand where auto_plan and status <> 'closed' order by created_at, id $$;
alter function app.brands_with_auto_plan() owner to mkt_definer;
revoke all on function app.brands_with_auto_plan() from public;
grant execute on function app.brands_with_auto_plan() to mkt_app;

revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.brands_with_auto_plan();
