-- Up Migration
-- A customer in a Special Economic Zone (owner ruling R244): a supply to a SEZ unit or developer is between states
-- for GST wherever the zone is, so it is taxed as IGST, never CGST and SGST, and the invoice says what it is. The
-- customer says so with their GSTIN. Additive, with a default: the orders already made are not SEZ supplies.

alter table app.checkout_order
  add column customer_sez boolean not null default false,
  add constraint checkout_order_sez check (
    not customer_sez
    or (customer_gstin is not null and coalesce(cgst_inr_micros, 0) = 0 and coalesce(sgst_inr_micros, 0) = 0)
  );

-- Down Migration
alter table app.checkout_order
  drop constraint checkout_order_sez,
  drop column customer_sez;
