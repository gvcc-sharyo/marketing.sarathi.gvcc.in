-- Up Migration
-- GST tax invoices (owner ruling R240). Numbered 0058 to stay clear of the pagespeed branch, which may add 0057.
-- 1. What the customer gives at checkout, kept on the order: the state (the place of supply; required by the
--    checkout, null on the orders made before this), and optionally the GSTIN, a legal name and a billing address.
--    A GSTIN always belongs to the state on the order.
-- 2. What the invoice is made from, fixed when the order is paid (or when an older order is given its state): the
--    seller's GSTIN as it was then, the SAC, and the tax charged split into CGST and SGST (same state) or IGST.
--    The three parts are set together and add up to the tax charged, to the paisa.
-- Additive, with defaults; the order table keeps its row policy and grants (mkt_app already updates it).

alter table app.checkout_order
  add column customer_state_code text check (customer_state_code ~ '^[0-9]{2}$'),
  add column customer_gstin text check (customer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  add column customer_legal_name text check (length(customer_legal_name) between 1 and 200),
  add column customer_address text check (length(customer_address) between 1 and 500),
  add column seller_gstin text check (seller_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  add column sac text not null default '998361' check (sac ~ '^[0-9]{6}$'),
  add column cgst_inr_micros bigint check (cgst_inr_micros >= 0),
  add column sgst_inr_micros bigint check (sgst_inr_micros >= 0),
  add column igst_inr_micros bigint check (igst_inr_micros >= 0),
  add constraint checkout_order_gstin_state check (
    customer_gstin is null or (customer_state_code is not null and left(customer_gstin, 2) = customer_state_code)
  ),
  add constraint checkout_order_tax_split check (
    (cgst_inr_micros is null and sgst_inr_micros is null and igst_inr_micros is null)
    or (cgst_inr_micros is not null and sgst_inr_micros is not null and igst_inr_micros is not null
        and cgst_inr_micros + sgst_inr_micros + igst_inr_micros = gst_inr_micros
        and (igst_inr_micros = 0 or (cgst_inr_micros = 0 and sgst_inr_micros = 0)))
  );

-- Down Migration
alter table app.checkout_order
  drop constraint checkout_order_tax_split,
  drop constraint checkout_order_gstin_state,
  drop column igst_inr_micros,
  drop column sgst_inr_micros,
  drop column cgst_inr_micros,
  drop column sac,
  drop column seller_gstin,
  drop column customer_address,
  drop column customer_legal_name,
  drop column customer_gstin,
  drop column customer_state_code;
