-- Up Migration
-- The website report (docs/superpowers/specs/2026-12-15-seo-aeo-report-design.md, plan 2026-12-16-site-report.md).
-- 1. A brand is a customer or a prospect (a business only known by its website, before it buys). A prospect has no
--    onboarding and never reaches the content plan. The owner brand list leaves prospects out; they have a list of
--    their own. Closing a prospect sets the existing status 'closed'.
-- 2. app.site_report: one row per report, brand-isolated, immutable once ready. Alters app.brand (one column with a
--    default): deploy when idle, as 0032.

alter table app.brand add column kind text not null default 'customer' check (kind in ('customer', 'prospect'));

grant create on schema app to mkt_definer;

create function app.create_prospect(p_name text, p_slug text)
returns uuid
language plpgsql security definer set search_path = pg_catalog, app
as $$
declare new_id uuid := gen_random_uuid();
begin
  perform set_config('app.brand_id', new_id::text, true);
  insert into app.brand (id, name, slug, kind) values (new_id, p_name, p_slug, 'prospect');
  insert into app.approval_setting (brand_id) values (new_id);
  return new_id;
end $$;
alter function app.create_prospect(text, text) owner to mkt_definer;
revoke all on function app.create_prospect(text, text) from public;
grant execute on function app.create_prospect(text, text) to mkt_app;

-- Closing changes one brand, so the definer may update status on prospects only.
create policy definer_close_prospect on app.brand for update to mkt_definer
  using (kind = 'prospect') with check (kind = 'prospect');
grant update (status, updated_at) on app.brand to mkt_definer;

create function app.close_prospect(p_brand_id uuid)
returns void
language plpgsql security definer set search_path = pg_catalog, app
as $$
begin
  update app.brand set status = 'closed', updated_at = now() where id = p_brand_id and kind = 'prospect';
  if not found then
    raise exception 'not a prospect' using errcode = '22023';
  end if;
end $$;
alter function app.close_prospect(uuid) owner to mkt_definer;
revoke all on function app.close_prospect(uuid) from public;
grant execute on function app.close_prospect(uuid) to mkt_app;

-- A closed prospect whose website is added again is opened again.
create function app.reopen_prospect(p_brand_id uuid)
returns void
language plpgsql security definer set search_path = pg_catalog, app
as $$
begin
  update app.brand set status = 'onboarding', updated_at = now()
   where id = p_brand_id and kind = 'prospect' and status = 'closed';
end $$;
alter function app.reopen_prospect(uuid) owner to mkt_definer;
revoke all on function app.reopen_prospect(uuid) from public;
grant execute on function app.reopen_prospect(uuid) to mkt_app;

-- The owner's brand list is customers only; prospects have their own list.
create or replace function app.brands_for_platform_owner(p_user uuid)
returns table (id uuid, name text, slug text, status app.brand_status)
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id, b.name, b.slug, b.status from app.brand b
   where b.kind = 'customer' and exists (select 1 from app.platform_owner o where o.user_id = p_user)
   order by b.slug
$$;

create function app.prospects_for_platform_owner(p_user uuid)
returns table (id uuid, name text, slug text, status app.brand_status)
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id, b.name, b.slug, b.status from app.brand b
   where b.kind = 'prospect' and exists (select 1 from app.platform_owner o where o.user_id = p_user)
   order by b.created_at desc, b.id
$$;
alter function app.prospects_for_platform_owner(uuid) owner to mkt_definer;
revoke all on function app.prospects_for_platform_owner(uuid) from public;
grant execute on function app.prospects_for_platform_owner(uuid) to mkt_app;

-- The weekly planner never visits a prospect, whatever its auto_plan setting says.
create or replace function app.brands_with_auto_plan() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$ select id from app.brand where auto_plan and status <> 'closed' and kind = 'customer' order by created_at, id $$;

revoke create on schema app from mkt_definer;

create table app.site_report (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references app.brand (id),
  state text not null check (state in ('queued', 'running', 'ready', 'failed')),
  site_url text not null,
  business_name text not null,
  other_names text[] not null default '{}',
  place text,
  competitors text[] not null default '{}',
  rerun_of uuid,
  run_id uuid,
  progress jsonb not null default '{}',
  measurements jsonb,
  findings jsonb,
  questions jsonb,
  probes jsonb,
  summary jsonb,
  score integer check (score between 0 and 100),
  partial boolean not null default false,
  partial_reasons text[] not null default '{}',
  failure jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (brand_id, id),
  foreign key (brand_id, rerun_of) references app.site_report (brand_id, id)
);

create index site_report_brand_created on app.site_report (brand_id, created_at desc);

alter table app.site_report enable row level security;
alter table app.site_report force row level security;
create policy brand_isolation on app.site_report
  using (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid)
  with check (brand_id = nullif(current_setting('app.brand_id', true), '')::uuid);

-- Reports are never deleted by the app; the entered site and names never change; results are written once.
grant select, insert on app.site_report to mkt_app;
grant update (state, run_id, progress, measurements, findings, questions, probes, summary, score, partial,
              partial_reasons, failure, finished_at) on app.site_report to mkt_app;
grant select on app.site_report to mkt_readonly;

create function app.site_report_immutable() returns trigger language plpgsql as $$
begin
  if old.state = 'ready' then
    raise exception 'a ready report cannot change' using errcode = '55000';
  end if;
  return new;
end $$;
create trigger site_report_immutable before update on app.site_report
  for each row execute function app.site_report_immutable();

-- Down Migration
drop table app.site_report;
drop function app.site_report_immutable();
grant create on schema app to mkt_definer;
create or replace function app.brands_for_platform_owner(p_user uuid)
returns table (id uuid, name text, slug text, status app.brand_status)
language sql stable security definer set search_path = pg_catalog, app
as $$
  select b.id, b.name, b.slug, b.status from app.brand b
   where exists (select 1 from app.platform_owner o where o.user_id = p_user)
   order by b.slug
$$;
create or replace function app.brands_with_auto_plan() returns setof uuid
language sql stable security definer set search_path = pg_catalog, app
as $$ select id from app.brand where auto_plan and status <> 'closed' order by created_at, id $$;
revoke create on schema app from mkt_definer;
drop function app.prospects_for_platform_owner(uuid);
drop function app.reopen_prospect(uuid);
drop function app.close_prospect(uuid);
drop function app.create_prospect(text, text);
revoke update (status, updated_at) on app.brand from mkt_definer;
drop policy definer_close_prospect on app.brand;
alter table app.brand drop column kind;
