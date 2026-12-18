-- Up Migration
-- The platform owner can pause a business (planning and new work stop) and make it active again. One definer
-- function, allowing only those two states and never touching a closed business.
grant create on schema app to mkt_definer;
create function app.set_brand_running(p_brand_id uuid, p_state text)
returns text
language plpgsql security definer set search_path = pg_catalog, app
as $$
declare current_status app.brand_status;
begin
  if p_state not in ('active', 'paused') then return 'bad_state'; end if;
  select status into current_status from app.brand where id = p_brand_id and kind = 'customer';
  if not found then return 'not_found'; end if;
  if current_status = 'closed' then return 'closed'; end if;
  if current_status::text = p_state then return 'unchanged'; end if;
  update app.brand set status = p_state::app.brand_status, updated_at = now() where id = p_brand_id;
  return 'changed';
end $$;
alter function app.set_brand_running(uuid, text) owner to mkt_definer;
revoke all on function app.set_brand_running(uuid, text) from public;
grant execute on function app.set_brand_running(uuid, text) to mkt_app;
revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.set_brand_running(uuid, text);
