import type { PoolClient } from '@mkt/db'
import type { SellerDetails } from '../config.ts'
import { fixInvoiceTax } from './orders.ts'
import { sellerStateOf, stateName } from './gst.ts'

// A paid order's GST tax invoice (CGST Rule 46; owner ruling R243), read from what was stored when it was paid. The
// seller's legal name and address are the deployment's settings; without them, or without the customer's state, no
// tax invoice is made.

// ready: the PDF can be made. needs_state: the order was paid before checkout asked for the state, and the customer
// adds it first. being_set_up: the seller's details (legal name, address, GSTIN) are not all set yet.
export type InvoiceStatus = 'ready' | 'needs_state' | 'being_set_up'

export interface InvoiceParty {
  name: string
  addressLines: string[]
  gstin: string | null
  stateCode: string
  stateName: string
}

export interface InvoiceData {
  invoiceNo: string
  paidAt: string
  periodStart: string | null
  periodEnd: string | null
  seller: InvoiceParty
  customer: InvoiceParty
  sac: string
  sez: boolean
  gstPercent: number
  // `credit`: prepaid AI content, bought once and used over 12 months, not a month of service.
  lines: Array<{ label: string; amountInrMicros: bigint; credit?: boolean }>
  subtotalInrMicros: bigint
  gstInrMicros: bigint
  totalInrMicros: bigint
  tax: { kind: 'cgst_sgst' | 'igst'; cgstInrMicros: bigint; sgstInrMicros: bigint; igstInrMicros: bigint }
  paymentReference: string | null
  method: string | null
}

// `split` is whether the tax split is on file, which it is only once a well-formed seller GSTIN was (fixInvoiceTax).
export function invoiceStatusOf(
  order: { stateCode: string | null; split: boolean },
  seller: SellerDetails | null,
): InvoiceStatus {
  if (order.stateCode === null) return 'needs_state'
  if (!seller || !order.split) return 'being_set_up'
  return 'ready'
}

export interface InvoiceListItem {
  orderId: string
  invoiceNo: string
  paidAt: string
  totalInrMicros: string
  status: InvoiceStatus
}

// Every paid order of the business, newest first, with whether its invoice can be downloaded.
export async function listInvoices(
  client: PoolClient,
  brandId: string,
  seller: SellerDetails | null,
): Promise<InvoiceListItem[]> {
  await fixInvoiceTax(client, brandId, seller)
  const { rows } = await client.query<{
    id: string
    invoice_no: string
    paid_at: Date
    total: string
    state_code: string | null
    split: boolean
  }>(
    `select id, invoice_no, paid_at, total_inr_micros::text as total, customer_state_code as state_code,
            cgst_inr_micros is not null as split
       from app.checkout_order
      where brand_id = $1 and state = 'paid' and invoice_no is not null
      order by paid_at desc, invoice_no desc`,
    [brandId],
  )
  return rows.map((r) => ({
    orderId: r.id,
    invoiceNo: r.invoice_no,
    paidAt: r.paid_at.toISOString(),
    totalInrMicros: r.total,
    status: invoiceStatusOf({ stateCode: r.state_code, split: r.split }, seller),
  }))
}

const linesOf = (text: string | null): string[] =>
  (text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')

// The invoice of one paid order of this brand: null when there is no such paid order; otherwise its status and,
// when ready, everything the document shows.
export async function readInvoice(
  client: PoolClient,
  brandId: string,
  orderId: string,
  seller: SellerDetails | null,
): Promise<{ status: InvoiceStatus; data: InvoiceData | null } | null> {
  await fixInvoiceTax(client, brandId, seller, orderId)
  const o = await client.query<{
    invoice_no: string
    paid_at: Date
    ps: string | null
    pe: string | null
    gst_percent: number
    subtotal: string
    gst: string
    total: string
    state_code: string | null
    gstin: string | null
    legal_name: string | null
    address: string | null
    seller_gstin: string | null
    sac: string
    sez: boolean
    cgst: string | null
    sgst: string | null
    igst: string | null
    seller_name: string | null
    seller_address: string | null
    invoice_name: string | null
  }>(
    `select o.invoice_no, o.paid_at, to_char(o.period_start, 'YYYY-MM-DD') as ps,
            to_char(o.period_end, 'YYYY-MM-DD') as pe, o.gst_percent, o.subtotal_inr_micros::text as subtotal,
            o.gst_inr_micros::text as gst, o.total_inr_micros::text as total, o.customer_state_code as state_code,
            o.customer_gstin as gstin, o.customer_address as address,
            o.seller_gstin, o.sac, o.customer_sez as sez, o.cgst_inr_micros::text as cgst, o.sgst_inr_micros::text as sgst,
            o.igst_inr_micros::text as igst, o.seller_name, o.seller_address, o.invoice_name
       from app.checkout_order o
      where o.brand_id = $1 and o.id = $2 and o.state = 'paid' and o.invoice_no is not null`,
    [brandId, orderId],
  )
  const row = o.rows[0]
  if (!row) return null
  const status = invoiceStatusOf({ stateCode: row.state_code, split: row.cgst !== null }, seller)
  const sellerState = sellerStateOf(row.seller_gstin)
  if (
    status !== 'ready' ||
    !row.seller_name ||
    !row.seller_address ||
    !row.invoice_name ||
    !row.state_code ||
    !row.seller_gstin ||
    !sellerState ||
    row.cgst === null ||
    row.sgst === null ||
    row.igst === null
  ) {
    return { status, data: null }
  }
  const lines = await client.query<{ service_key: string; label: string; amount: string }>(
    `select l.service_key, l.label, l.amount_inr_micros::text as amount
       from app.checkout_order_line l join app.service s on s.key = l.service_key
      where l.brand_id = $1 and l.order_id = $2 order by s.sort`,
    [brandId, orderId],
  )
  const pay = await client.query<{ ref: string; method: string | null }>(
    `select provider_payment_id as ref, method from app.payment
      where brand_id = $1 and order_id = $2 order by created_at limit 1`,
    [brandId, orderId],
  )
  return {
    status,
    data: {
      invoiceNo: row.invoice_no,
      paidAt: row.paid_at.toISOString(),
      periodStart: row.ps,
      periodEnd: row.pe,
      seller: {
        name: row.seller_name,
        addressLines: linesOf(row.seller_address),
        gstin: row.seller_gstin,
        stateCode: sellerState,
        stateName: stateName(sellerState) ?? sellerState,
      },
      customer: {
        name: row.invoice_name,
        addressLines: linesOf(row.address),
        gstin: row.gstin,
        stateCode: row.state_code,
        stateName: stateName(row.state_code) ?? row.state_code,
      },
      sac: row.sac,
      sez: row.sez,
      gstPercent: row.gst_percent,
      lines: lines.rows.map((l) => ({
        label: l.label,
        amountInrMicros: BigInt(l.amount),
        ...(l.service_key === 'content' ? { credit: true } : {}),
      })),
      subtotalInrMicros: BigInt(row.subtotal),
      gstInrMicros: BigInt(row.gst),
      totalInrMicros: BigInt(row.total),
      tax: {
        kind: !row.sez && sellerState === row.state_code ? 'cgst_sgst' : 'igst',
        cgstInrMicros: BigInt(row.cgst),
        sgstInrMicros: BigInt(row.sgst),
        igstInrMicros: BigInt(row.igst),
      },
      paymentReference: pay.rows[0]?.ref ?? null,
      method: pay.rows[0]?.method ?? null,
    },
  }
}
