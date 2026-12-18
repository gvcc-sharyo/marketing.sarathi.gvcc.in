-- Up Migration
-- The platform owner can close a business that is not active (it leaves the normal list; its orders, invoices and
-- audit log stay), reopen it, and hand it to another person. Each is one definer function that does only that, so
-- the core's own role gains no general right to change a brand's status or its memberships.
grant create on schema app to mkt_definer;
grant usage on schema auth to mkt_definer;
grant select (id, email) on auth."user" to mkt_definer;
grant update (user_id, role) on app.membership to mkt_definer;
grant delete on app.membership to mkt_definer;
create policy definer_update_membership on app.membership for update to mkt_definer using (true) with check (true);
create policy definer_delete_membership on app.membership for delete to mkt_definer using (true);
create policy definer_status_customer on app.brand for update to mkt_definer
  using (kind = 'customer') with check (kind = 'customer');

create function app.close_brand(p_brand_id uuid)
returns text
language plpgsql security definer set search_path = pg_catalog, app
as $$
declare current_status app.brand_status;
begin
  select status into current_status from app.brand where id = p_brand_id and kind = 'customer';
  if not found then return 'not_found'; end if;
  if current_status = 'active' then return 'active'; end if;
  if current_status = 'closed' then return 'already_closed'; end if;
  update app.brand set status = 'closed', updated_at = now() where id = p_brand_id;
  return 'closed';
end $$;
alter function app.close_brand(uuid) owner to mkt_definer;
revoke all on function app.close_brand(uuid) from public;
grant execute on function app.close_brand(uuid) to mkt_app;

-- Opened again, it is paused: nothing starts by itself until the owner moves it on.
create function app.reopen_brand(p_brand_id uuid)
returns text
language plpgsql security definer set search_path = pg_catalog, app
as $$
begin
  update app.brand set status = 'paused', updated_at = now()
   where id = p_brand_id and kind = 'customer' and status = 'closed';
  if not found then return 'not_closed'; end if;
  return 'reopened';
end $$;
alter function app.reopen_brand(uuid) owner to mkt_definer;
revoke all on function app.reopen_brand(uuid) from public;
grant execute on function app.reopen_brand(uuid) to mkt_app;

-- The person with this email becomes the business admin and everyone else loses access. Answers the new person's
-- id, how many people lost access, or null when there is no such account.
create function app.hand_over_brand(p_brand_id uuid, p_email text, p_by uuid)
returns table (new_user uuid, removed integer)
language plpgsql security definer set search_path = pg_catalog, app
as $$
declare target uuid; gone integer;
begin
  perform 1 from app.brand where id = p_brand_id and kind = 'customer';
  if not found then return; end if;
  select u.id into target from auth."user" u where lower(u.email) = lower(p_email);
  if target is null then return; end if;
  delete from app.membership where brand_id = p_brand_id and user_id <> target;
  get diagnostics gone = row_count;
  if exists (select 1 from app.membership where brand_id = p_brand_id and user_id = target) then
    update app.membership set role = 'brand_admin' where brand_id = p_brand_id and user_id = target;
  else
    insert into app.membership (brand_id, user_id, role, created_by) values (p_brand_id, target, 'brand_admin', p_by);
  end if;
  return query select target, gone;
end $$;
alter function app.hand_over_brand(uuid, text, uuid) owner to mkt_definer;
revoke all on function app.hand_over_brand(uuid, text, uuid) from public;
grant execute on function app.hand_over_brand(uuid, text, uuid) to mkt_app;
revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.hand_over_brand(uuid, text, uuid);
drop function app.reopen_brand(uuid);
drop function app.close_brand(uuid);
drop policy definer_status_customer on app.brand;
drop policy definer_delete_membership on app.membership;
drop policy definer_update_membership on app.membership;
revoke delete on app.membership from mkt_definer;
revoke update (user_id, role) on app.membership from mkt_definer;
revoke select (id, email) on auth."user" from mkt_definer;
revoke usage on schema auth from mkt_definer;
