-- Up Migration
-- The reminder of the rules (ruling R250). The IT Rules ask an intermediary to remind its users of the rules, the
-- privacy notice and what follows from breaking them at least once every three months. Which person is due is derived,
-- not stored: someone who belongs to a customer business, joined before the cutoff and has had no reminder since it.
-- One row per person, under one of their businesses, because a notification belongs to a business. The platform
-- owner runs the service and is not reminded.
grant create on schema app to mkt_definer;
grant usage on schema auth to mkt_definer;
grant select ("createdAt") on auth."user" to mkt_definer;

create function app.members_due_rules_reminder(p_cutoff timestamptz, p_limit integer)
returns table (brand_id uuid, user_id uuid)
language sql stable security definer set search_path = pg_catalog, app
as $$
  select distinct on (m.user_id) m.brand_id, m.user_id
    from app.membership m
    join app.brand b on b.id = m.brand_id and b.kind = 'customer' and b.status not in ('closed', 'offboarding')
    join auth."user" u on u.id = m.user_id
   where u."createdAt" <= p_cutoff
     and not exists (select 1 from app.platform_owner o where o.user_id = m.user_id)
     and not exists (
       select 1 from app.notification n
        where n.user_id = m.user_id and n.kind = 'rules_reminder' and n.created_at > p_cutoff
     )
   order by m.user_id, b.created_at, b.id
   limit p_limit
$$;
alter function app.members_due_rules_reminder(timestamptz, integer) owner to mkt_definer;
revoke all on function app.members_due_rules_reminder(timestamptz, integer) from public;
grant execute on function app.members_due_rules_reminder(timestamptz, integer) to mkt_app;

revoke create on schema app from mkt_definer;

-- Down Migration
drop function app.members_due_rules_reminder(timestamptz, integer);
revoke select ("createdAt") on auth."user" from mkt_definer;
