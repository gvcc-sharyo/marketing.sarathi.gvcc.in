import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { enqueueNotification } from '../notify/notifications.ts'
import type { AuditSink } from '../ports.ts'
import type { PaymentProvider } from './provider.ts'
import {
  financialYear,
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
}

export interface CatalogueRow extends PricedService {
  plain: string
  sort: number
}

export async function readCatalogue(
  client: PoolClient,
): Promise<{ services: CatalogueRow[]; gstPercent: number; invoicePrefix: string }> {
  const services = await client.query<{
    key: string
    name: string
    plain: string
    sort: number
    price: string | null
  }>(`select key, name, plain, sort, price_inr_micros::text as price from app.service order by sort`)
  const settings = await client.query<{ key: string; value: string }>(
    `select key, value from app.platform_setting where key in ('gst_percent', 'invoice_prefix')`,
  )
  const setting = (k: string, fallback: string) => settings.rows.find((r) => r.key === k)?.value ?? fallback
  return {
    services: services.rows.map((r) => ({
      key: r.key,
      name: r.name,
      plain: r.plain,
      sort: r.sort,
      priceInrMicros: r.price === null ? null : BigInt(r.price),
    })),
    gstPercent: Number(setting('gst_percent', '18')),
    invoicePrefix: setting('invoice_prefix', 'INV'),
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

export async function createOrder(
  deps: OrderDeps,
  brandId: string,
  userId: string,
  selection: Selection,
): Promise<CreatedOrder> {
  const today = deps.now().toISOString().slice(0, 10)
  const priced = await withBrand(deps.pool, brandId, async (client) => {
    const brand = await client.query<{ self_serve: boolean }>(
      `select self_serve from app.brand where id = $1`,
      [brandId],
    )
    if (!brand.rows[0]?.self_serve) {
      throw new OrderError(409, 'not_self_serve', 'This business is not set up to order services itself.')
    }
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
  const receipt = `mkt-${Date.now().toString(36)}`
  const remote = await deps.provider.createOrder({ amountPaise: paise(priced.totalInrMicros), receipt })
  const orderId = await withBrand(deps.pool, brandId, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `insert into app.checkout_order
         (brand_id, selection, subtotal_inr_micros, gst_percent, gst_inr_micros, total_inr_micros,
          provider, provider_order_id, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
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
        detail: { total: priced.totalInrMicros.toString(), provider: deps.provider.mode },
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
    }>(
      `select id, state, total_inr_micros::text as total, invoice_no, created_by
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
    const today = at.toISOString().slice(0, 10)
    await client.query(
      `update app.checkout_order set state = 'paid', paid_at = $2, invoice_no = $3,
              period_start = $4::date, period_end = ($4::date + interval '1 month' - interval '1 day')::date
        where id = $1`,
      [order.id, at, invoiceNo, today],
    )
    // What was bought now exists for the business: the services start "setting up" until the questionnaire is done.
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
  }>(
    `select id, state, selection, subtotal_inr_micros::text as subtotal, gst_percent, gst_inr_micros::text as gst,
            total_inr_micros::text as total, provider, provider_order_id, invoice_no, paid_at,
            to_char(period_start, 'YYYY-MM-DD') as ps, to_char(period_end, 'YYYY-MM-DD') as pe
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
  }
}
