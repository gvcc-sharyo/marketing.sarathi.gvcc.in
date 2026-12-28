-- Up Migration
-- The reminder before a paid month ends (ruling R252). Nothing renews by itself, and scheduled work stops with the
-- month (0059), so the person who manages the business is told three days before. Who is due is derived: a brand
-- admin of a customer business with a service whose paid month ends between today and today + 3 (India), who has had
-- no such reminder for this business since p_since.
grant create on schema app to mkt_definer;

create function app.admins_due_period_reminder(p_today date, p_since timestamptz, p_limit integer)
returns table (brand_id uuid, user_id uuid)
language sql stable security definer set search_path = pg_catalog, app
as $$
  select m.brand_id, m.user_id
    from app.membership m
    join app.brand b on b.id = m.brand_id and b.kind = 'customer' and b.status not in ('closed', 'offboarding')
   where m.role = 'brand_admin'
     and exists (
       select 1 from app.brand_service s
        where s.brand_id = b.id and s.state <> 'ended' and s.period_end between p_today and p_today + 3
     )
     and not exists (
       select 1 from app.notification n
        where n.brand_id = m.brand_id and n.user_id = m.user_id and n.kind = 'period_ending' and n.created_at > p_since
     )
   order by m.brand_id, m.user_id
   limit p_limit
$$;
alter function app.admins_due_period_reminder(date, timestamptz, integer) owner to mkt_definer;
revoke all on function app.admins_due_period_reminder(date, timestamptz, integer) from public;
grant execute on function app.admins_due_period_reminder(date, timestamptz, integer) to mkt_app;

revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.admins_due_period_reminder(date, timestamptz, integer);
