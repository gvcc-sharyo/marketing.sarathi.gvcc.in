import { TERMS_VERSION } from '@mkt/shared'
import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { enqueueNotification } from '../notify/notifications.ts'
import type { AuditSink } from '../ports.ts'
import type { SellerDetails } from '../config.ts'
import { printable, sellerStateOf, splitTax, stateName, type Billing } from './gst.ts'
import type { PaymentProvider } from './provider.ts'
import { floorPriceInr, MONTHLY_COST_INR } from './margin.ts'
import { boughtSelection } from '../routes/accounts.ts'
import {
  financialYear,
  gstOf,
  indiaDate,
  PricingError,
  invoiceNumber,
  paise,
  quote,
  type PricedService,
  type Quote,
  type Selection,
} from './pricing.ts'

export interface OrderDeps {
  pool: Pool
  provider: PaymentProvider
  audit: AuditSink
  now: () => Date
  // Unset, no tax invoice is made: its name and address are stored on the order once they are.
  seller?: SellerDetails | null
}

export interface CatalogueRow extends PricedService {
  plain: string
  sort: number
}

export async function readCatalogue(client: PoolClient): Promise<{
  services: CatalogueRow[]
  gstPercent: number
  invoicePrefix: string
  sellerGstin: string | null
}> {
  const services = await client.query<{
    key: string
    name: string
    plain: string
    sort: number
    price: string | null
  }>(`select key, name, plain, sort, price_inr_micros::text as price from app.service order by sort`)
  const settings = await client.query<{ key: string; value: string }>(
    `select key, value from app.platform_setting where key in ('gst_percent', 'invoice_prefix', 'gstin')`,
  )
  const setting = (k: string, fallback: string) => settings.rows.find((r) => r.key === k)?.value ?? fallback
  // A price under the floor for what the service costs is treated as no price: it is shown as to follow and
  // cannot be ordered.
  const sellable = (key: string, price: string | null): bigint | null => {
    if (price === null) return null
    const micros = BigInt(price)
    return micros < BigInt(floorPriceInr(MONTHLY_COST_INR[key] ?? 0)) * 1_000_000n ? null : micros
  }
  return {
    services: services.rows.map((r) => ({
      key: r.key,
      name: r.name,
      plain: r.plain,
      sort: r.sort,
      priceInrMicros: sellable(r.key, r.price),
    })),
    gstPercent: Number(setting('gst_percent', '18')),
    invoicePrefix: setting('invoice_prefix', 'INV'),
    sellerGstin: settings.rows.find((r) => r.key === 'gstin')?.value ?? null,
  }
}

export class OrderError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export interface CreatedOrder {
  orderId: string
  provider: PaymentProvider['mode']
  providerOrderId: string
  keyId: string | null
  amountPaise: number
  quote: Quote
}

// Services still running or set up cannot be bought again: a second payment would buy nothing.
async function alreadyBought(
  client: PoolClient,
  brandId: string,
  keys: string[],
  today: string,
): Promise<string[]> {
  if (keys.length === 0) return []
  const { rows } = await client.query<{ service_key: string }>(
    `select service_key from app.brand_service
      where brand_id = $1 and service_key = any($2) and state <> 'ended'
        and (period_end is null or period_end >= $3::date)`,
    [brandId, keys, today],
  )
  return rows.map((r) => r.service_key)
}

// With no name typed, the invoice carries the business name, so that one has to be printable too.
async function checkInvoiceName(client: PoolClient, brandId: string, billing: Billing): Promise<void> {
  if (billing.legalName) return
  const brand = await client.query<{ name: string }>(`select name from app.brand where id = $1`, [brandId])
  if (brand.rows[0] && !printable(brand.rows[0].name)) {
    throw new PricingError('name_needed', 'Enter the name for the invoice in English letters.')
  }
}

type OrderKind = 'services' | 'credit'

async function requireSelfServe(client: PoolClient, brandId: string): Promise<void> {
  const brand = await client.query<{ self_serve: boolean }>(
    `select self_serve from app.brand where id = $1`,
    [brandId],
  )
  if (!brand.rows[0]?.self_serve) {
    throw new OrderError(409, 'not_self_serve', 'This business is not set up to order services itself.')
  }
}

export async function createOrder(
  deps: OrderDeps,
  brandId: string,
  userId: string,
  selection: Selection,
  billing: Billing,
): Promise<CreatedOrder> {
  const today = indiaDate(deps.now())
  const priced = await withBrand(deps.pool, brandId, async (client) => {
    await requireSelfServe(client, brandId)
    await checkInvoiceName(client, brandId, billing)
    const cat = await readCatalogue(client)
    const q = quote(selection, cat.services, cat.gstPercent)
    const dup = await alreadyBought(
      client,
      brandId,
      q.lines.map((l) => l.serviceKey),
      today,
    )
    if (dup.length > 0) {
      throw new OrderError(
        409,
        'already_bought',
        `Already running: ${dup.join(', ')}. Choose something else.`,
      )
    }
    return q
  })
  return openOrder(deps, brandId, userId, 'services', selection, billing, priced)
}

// A top up of AI credit, by a business that has already ordered: one line, the amount chosen from the offered ones.
export async function createCreditOrder(
  deps: OrderDeps,
  brandId: string,
  userId: string,
  amountInr: number,
  billing: Billing,
): Promise<CreatedOrder> {
  const priced = await withBrand(deps.pool, brandId, async (client) => {
    await requireSelfServe(client, brandId)
    if (!(await boughtSelection(client, brandId))) {
      throw new OrderError(409, 'order_first', 'Order a service first. You can top up after that.')
    }
    await checkInvoiceName(client, brandId, billing)
    const { gstPercent } = await readCatalogue(client)
    const amount = BigInt(amountInr) * 1_000_000n
    const gst = gstOf(amount, gstPercent)
    return {
      lines: [{ serviceKey: 'content', label: 'AI content credit', amountInrMicros: amount }],
      subtotalInrMicros: amount,
      gstPercent,
      gstInrMicros: gst,
      totalInrMicros: amount + gst,
    }
  })
  const chosen: Selection = { services: [], platforms: [], content: 'ai', aiTools: [] }
  return openOrder(deps, brandId, userId, 'credit', chosen, billing, priced)
}

async function openOrder(
  deps: OrderDeps,
  brandId: string,
  userId: string,
  kind: OrderKind,
  selection: Selection,
  billing: Billing,
  priced: Quote,
): Promise<CreatedOrder> {
  const receipt = `mkt-${Date.now().toString(36)}`
  const remote = await deps.provider.createOrder({ amountPaise: paise(priced.totalInrMicros), receipt })
  const orderId = await withBrand(deps.pool, brandId, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `insert into app.checkout_order
         (brand_id, selection, subtotal_inr_micros, gst_percent, gst_inr_micros, total_inr_micros,
          provider, provider_order_id, created_by,
          customer_state_code, customer_gstin, customer_legal_name, customer_address, customer_sez, kind)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
      [
        brandId,
        JSON.stringify(selection),
        priced.subtotalInrMicros.toString(),
        priced.gstPercent,
        priced.gstInrMicros.toString(),
        priced.totalInrMicros.toString(),
        deps.provider.mode,
        remote.id,
        userId,
        billing.stateCode,
        billing.gstin,
        billing.legalName,
        billing.address,
        billing.sez,
        kind,
      ],
    )
    const id = inserted.rows[0]!.id
    for (const l of priced.lines) {
      await client.query(
        `insert into app.checkout_order_line (brand_id, order_id, service_key, label, amount_inr_micros)
         values ($1, $2, $3, $4, $5)`,
        [brandId, id, l.serviceKey, l.label, l.amountInrMicros.toString()],
      )
    }
    await deps.audit.record(
      {
        action: 'order.created',
        actor: userId,
        brandId,
        subject: id,
        outcome: 'success',
        // The order is refused unless the terms were ticked (routes/checkout.ts).
        detail: {
          total: priced.totalInrMicros.toString(),
          kind,
          provider: deps.provider.mode,
          termsVersion: TERMS_VERSION,
        },
      },
      client,
    )
    return id
  })
  return {
    orderId,
    provider: deps.provider.mode,
    providerOrderId: remote.id,
    keyId: deps.provider.keyId,
    amountPaise: paise(priced.totalInrMicros),
    quote: priced,
  }
}

export type SettleResult =
  | { status: 'paid'; orderId: string; invoiceNo: string }
  | { status: 'already_paid'; orderId: string }
  | { status: 'unknown_order' }
  | { status: 'amount_mismatch'; orderId: string }

// Marks an order paid once, whoever tells us first (the browser's confirmation or the provider's webhook): a second
// call finds it paid and does nothing. `paidPaise` is the amount the provider reports, when it reports one; it must
// equal the order's total or nothing is recorded as paid.
export async function settleOrder(
  deps: OrderDeps,
  input: {
    providerOrderId: string
    providerPaymentId: string
    method: string | null
    paidPaise: number | null
  },
): Promise<SettleResult> {
  const found = await deps.pool.query<{ brand_id: string | null }>(
    `select app.order_brand_for_provider_order($1) as brand_id`,
    [input.providerOrderId],
  )
  const brandId = found.rows[0]?.brand_id
  if (!brandId) return { status: 'unknown_order' }
  return withBrand(deps.pool, brandId, async (client): Promise<SettleResult> => {
    const o = await client.query<{
      id: string
      state: string
      total: string
      invoice_no: string | null
      created_by: string
      kind: OrderKind
    }>(
      `select id, state, total_inr_micros::text as total, invoice_no, created_by, kind
         from app.checkout_order where provider_order_id = $1 for update`,
      [input.providerOrderId],
    )
    const order = o.rows[0]
    if (!order) return { status: 'unknown_order' }
    if (order.state === 'paid') return { status: 'already_paid', orderId: order.id }
    const total = BigInt(order.total)
    if (input.paidPaise !== null && BigInt(input.paidPaise) * 10_000n !== total) {
      await deps.audit.record(
        {
          action: 'order.amount_mismatch',
          actor: null,
          actorKind: 'system',
          brandId,
          subject: order.id,
          outcome: 'failure',
          detail: { expected: total.toString(), reportedPaise: input.paidPaise },
        },
        client,
      )
      return { status: 'amount_mismatch', orderId: order.id }
    }
    const at = deps.now()
    const fy = financialYear(at)
    const counter = await client.query<{ last: number }>(
      `insert into app.invoice_counter (fy, last) values ($1, 1)
       on conflict (fy) do update set last = app.invoice_counter.last + 1 returning last`,
      [fy],
    )
    const prefix = (
      await client.query<{ value: string }>(
        `select value from app.platform_setting where key = 'invoice_prefix'`,
      )
    ).rows[0]?.value
    const invoiceNo = invoiceNumber(prefix ?? 'INV', fy, counter.rows[0]!.last)
    await client.query(
      `insert into app.payment (brand_id, order_id, provider_payment_id, amount_inr_micros, method)
       values ($1, $2, $3, $4, $5) on conflict (provider_payment_id) do nothing`,
      [brandId, order.id, input.providerPaymentId, total.toString(), input.method],
    )
    const today = indiaDate(at)
    // A credit top up buys no month of service: it has no period, and no service changes with it.
    const month = order.kind === 'services'
    await client.query(
      `update app.checkout_order set state = 'paid', paid_at = $2, invoice_no = $3,
              period_start = $4::date, period_end = ($4::date + interval '1 month' - interval '1 day')::date
        where id = $1`,
      [order.id, at, invoiceNo, month ? today : null],
    )
    await fixInvoiceTax(client, brandId, deps.seller ?? null, order.id)
    // What was bought now exists for the business: the services start "setting up" until the questionnaire is done.
    if (month)
      await client.query(
        `insert into app.brand_service (brand_id, service_key, state, period_start, period_end, monthly_fee_inr_micros)
       select l.brand_id, l.service_key, 'setting_up', $2::date, ($2::date + interval '1 month' - interval '1 day')::date,
              case when l.service_key = 'content' then null else l.amount_inr_micros end
         from app.checkout_order_line l where l.order_id = $1
       on conflict (brand_id, service_key) do update set
         state = 'setting_up', period_start = excluded.period_start, period_end = excluded.period_end,
         monthly_fee_inr_micros = excluded.monthly_fee_inr_micros`,
        [order.id, today],
      )
    await deps.audit.record(
      {
        action: 'order.paid',
        actor: order.created_by,
        brandId,
        subject: order.id,
        outcome: 'success',
        detail: { invoice: invoiceNo, total: total.toString(), method: input.method },
      },
      client,
    )
    // The receipt email: queued in the same transaction, so it exists if and only if the payment does.
    await enqueueNotification(client, {
      brandId,
      userId: order.created_by,
      kind: 'order_paid',
      subject: { kind: 'order', id: order.id },
    })
    return { status: 'paid', orderId: order.id, invoiceNo }
  })
}

export interface OrderView {
  id: string
  state: 'created' | 'paid'
  lines: Array<{ serviceKey: string; label: string; amountInrMicros: string }>
  subtotalInrMicros: string
  gstPercent: number
  gstInrMicros: string
  totalInrMicros: string
  selection: Selection
  provider: 'razorpay' | 'stand_in'
  providerOrderId: string
  invoiceNo: string | null
  paidAt: string | null
  periodStart: string | null
  periodEnd: string | null
  method: string | null
  // What the customer gave for the invoice; the state is null on an order made before checkout asked for it.
  billing: {
    state: { code: string; name: string } | null
    gstin: string | null
    legalName: string | null
    address: string | null
    sez: boolean
  }
  // The tax charged, split by the place of supply, once the order is paid and its state is on file.
  tax: {
    kind: 'cgst_sgst' | 'igst'
    cgstInrMicros: string
    sgstInrMicros: string
    igstInrMicros: string
  } | null
}

export async function readOrder(
  client: PoolClient,
  brandId: string,
  orderId: string,
): Promise<OrderView | null> {
  const o = await client.query<{
    id: string
    state: 'created' | 'paid'
    selection: Selection
    subtotal: string
    gst_percent: number
    gst: string
    total: string
    provider: 'razorpay' | 'stand_in'
    provider_order_id: string
    invoice_no: string | null
    paid_at: Date | null
    ps: string | null
    pe: string | null
    state_code: string | null
    gstin: string | null
    legal_name: string | null
    address: string | null
    cgst: string | null
    sgst: string | null
    igst: string | null
    seller_gstin: string | null
    sez: boolean
  }>(
    `select id, state, selection, subtotal_inr_micros::text as subtotal, gst_percent, gst_inr_micros::text as gst,
            total_inr_micros::text as total, provider, provider_order_id, invoice_no, paid_at,
            to_char(period_start, 'YYYY-MM-DD') as ps, to_char(period_end, 'YYYY-MM-DD') as pe,
            customer_state_code as state_code, customer_gstin as gstin, customer_legal_name as legal_name,
            customer_address as address, cgst_inr_micros::text as cgst, sgst_inr_micros::text as sgst,
            igst_inr_micros::text as igst, seller_gstin, customer_sez as sez
       from app.checkout_order where brand_id = $1 and id = $2`,
    [brandId, orderId],
  )
  const row = o.rows[0]
  if (!row) return null
  const lines = await client.query<{ service_key: string; label: string; amount: string }>(
    `select l.service_key, l.label, l.amount_inr_micros::text as amount
       from app.checkout_order_line l join app.service s on s.key = l.service_key
      where l.order_id = $1 order by s.sort`,
    [orderId],
  )
  const pay = await client.query<{ method: string | null }>(
    `select method from app.payment where order_id = $1 order by created_at limit 1`,
    [orderId],
  )
  return {
    id: row.id,
    state: row.state,
    lines: lines.rows.map((l) => ({ serviceKey: l.service_key, label: l.label, amountInrMicros: l.amount })),
    subtotalInrMicros: row.subtotal,
    gstPercent: row.gst_percent,
    gstInrMicros: row.gst,
    totalInrMicros: row.total,
    selection: row.selection,
    provider: row.provider,
    providerOrderId: row.provider_order_id,
    invoiceNo: row.invoice_no,
    paidAt: row.paid_at ? row.paid_at.toISOString() : null,
    periodStart: row.ps,
    periodEnd: row.pe,
    method: pay.rows[0]?.method ?? null,
    billing: {
      state: describeState(row.state_code),
      gstin: row.gstin,
      legalName: row.legal_name,
      address: row.address,
      sez: row.sez,
    },
    tax:
      row.cgst !== null && row.sgst !== null && row.igst !== null
        ? {
            kind: !row.sez && sellerStateOf(row.seller_gstin) === row.state_code ? 'cgst_sgst' : 'igst',
            cgstInrMicros: row.cgst,
            sgstInrMicros: row.sgst,
            igstInrMicros: row.igst,
          }
        : null,
  }
}

// Fixes what a paid order's tax invoice is made from, each part once, so an invoice reads the same whenever it is
// downloaded: the seller's GSTIN and the tax charged split by the customer's state, then the seller's name and address
// and the name the customer is billed as. Nothing happens for an order with no state on file (made before checkout
// asked for it) or while the seller's details are unset; the next call tries again.
export async function fixInvoiceTax(
  client: PoolClient,
  brandId: string,
  seller: SellerDetails | null,
  orderId?: string,
): Promise<void> {
  const setting = await client.query<{ value: string }>(
    `select value from app.platform_setting where key = 'gstin'`,
  )
  const sellerGstin = setting.rows[0]?.value ?? null
  const sellerState = sellerStateOf(sellerGstin)
  if (sellerGstin && sellerState) await fixSplit(client, brandId, sellerGstin, sellerState, orderId)
  if (!seller) return
  await client.query(
    `update app.checkout_order o
        set seller_name = $3, seller_address = $4, invoice_name = coalesce(o.customer_legal_name, o.invoice_name, left(b.name, 200))
       from app.brand b
      where b.id = o.brand_id and o.brand_id = $1 and o.state = 'paid' and o.cgst_inr_micros is not null
        and o.seller_name is null and ($2::uuid is null or o.id = $2::uuid)`,
    [brandId, orderId ?? null, seller.legalName, seller.addressLines.join('\n')],
  )
}

async function fixSplit(
  client: PoolClient,
  brandId: string,
  sellerGstin: string,
  sellerState: string,
  orderId: string | undefined,
): Promise<void> {
  const open = await client.query<{ id: string; gst: string; state_code: string; sez: boolean }>(
    `select id, gst_inr_micros::text as gst, customer_state_code as state_code, customer_sez as sez
       from app.checkout_order
      where brand_id = $1 and state = 'paid' and customer_state_code is not null and cgst_inr_micros is null
        and ($2::uuid is null or id = $2::uuid)
      for update`,
    [brandId, orderId ?? null],
  )
  for (const row of open.rows) {
    const split = splitTax(BigInt(row.gst), sellerState, row.state_code, row.sez)
    await client.query(
      `update app.checkout_order
          set seller_gstin = $2, cgst_inr_micros = $3, sgst_inr_micros = $4, igst_inr_micros = $5
        where id = $1 and cgst_inr_micros is null`,
      [
        row.id,
        sellerGstin,
        split.cgstInrMicros.toString(),
        split.sgstInrMicros.toString(),
        split.igstInrMicros.toString(),
      ],
    )
  }
}

export type AddBillingResult = 'added' | 'not_found' | 'already_set'

// An order paid before checkout asked for the state gets it once, afterwards; the invoice details on file are never
// changed, since an invoice may already have been issued from them.
export async function addBilling(
  client: PoolClient,
  brandId: string,
  orderId: string,
  billing: Billing,
  seller: SellerDetails | null,
): Promise<AddBillingResult> {
  const found = await client.query<{ state: string; state_code: string | null }>(
    `select state, customer_state_code as state_code from app.checkout_order
      where brand_id = $1 and id = $2 for update`,
    [brandId, orderId],
  )
  const row = found.rows[0]
  if (!row || row.state !== 'paid') return 'not_found'
  if (row.state_code !== null) return 'already_set'
  await checkInvoiceName(client, brandId, billing)
  await client.query(
    `update app.checkout_order
        set customer_state_code = $2, customer_gstin = $3, customer_legal_name = $4, customer_address = $5,
            customer_sez = $6
      where id = $1`,
    [orderId, billing.stateCode, billing.gstin, billing.legalName, billing.address, billing.sez],
  )
  await fixInvoiceTax(client, brandId, seller, orderId)
  return 'added'
}

export const describeState = (code: string | null): { code: string; name: string } | null => {
  const name = stateName(code)
  return code && name ? { code, name } : null
}
