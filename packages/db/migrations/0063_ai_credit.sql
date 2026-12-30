-- Up Migration
-- AI credit is prepaid (owner, 30 Dec 2026): paid once, used up as things are made, topped up when the customer
-- chooses. A top up is an order of its own kind, so it never counts as "what the business bought". The balance is
-- worked out from the paid orders and app.spend_entry; no new table.
alter table app.checkout_order
  add column kind text not null default 'services' check (kind in ('services', 'credit'));

-- The starting credit is Rs 1,000. A price the owner has already changed is left as it is.
update app.service set price_inr_micros = 1000000000 where key = 'content' and price_inr_micros = 6000000000;

-- "Your AI credit is low" joins the spending alerts.
alter table app.spend_alert drop constraint spend_alert_kind_check;
alter table app.spend_alert add constraint spend_alert_kind_check
  check (kind in ('at50', 'at80', 'at100', 'early', 'lowCredit'));

-- Down Migration
-- Refused while a low-credit alert exists (the old check does not allow it).
alter table app.spend_alert drop constraint spend_alert_kind_check;
alter table app.spend_alert add constraint spend_alert_kind_check check (kind in ('at50', 'at80', 'at100', 'early'));
update app.service set price_inr_micros = 6000000000 where key = 'content' and price_inr_micros = 1000000000;
alter table app.checkout_order drop column kind;
