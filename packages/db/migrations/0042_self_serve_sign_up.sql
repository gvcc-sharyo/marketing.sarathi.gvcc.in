-- Up Migration
-- Self-serve sign-up (docs/mockups/billing.html): a visitor makes their own account and business.
-- 1. app.brand.site_url: the website the customer gave, read by the research later.
-- 2. app.sign_up_business: one definer function makes the business (self-serve, with its approval settings) and the
--    first membership (brand_admin) of the person who signed up. The core's own role has no right to insert a
--    membership, so this is the only way one is made outside an invite, and it makes only that one.

alter table app.brand add column site_url text check (site_url is null or char_length(site_url) <= 300);

grant create on schema app to mkt_definer;
create function app.sign_up_business(p_user uuid, p_name text, p_slug text, p_site text)
returns uuid
language plpgsql security definer set search_path = pg_catalog, app
as $$
declare new_id uuid := gen_random_uuid();
begin
  perform set_config('app.brand_id', new_id::text, true);
  insert into app.brand (id, name, slug, self_serve, site_url) values (new_id, p_name, p_slug, true, p_site);
  insert into app.approval_setting (brand_id) values (new_id);
  insert into app.membership (brand_id, user_id, role, created_by) values (new_id, p_user, 'brand_admin', p_user);
  return new_id;
end $$;
alter function app.sign_up_business(uuid, text, text, text) owner to mkt_definer;
revoke all on function app.sign_up_business(uuid, text, text, text) from public;
grant execute on function app.sign_up_business(uuid, text, text, text) to mkt_app;
revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.sign_up_business(uuid, text, text, text);
alter table app.brand drop column site_url;
