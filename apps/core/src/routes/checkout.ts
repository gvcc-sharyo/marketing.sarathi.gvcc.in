import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { rawBodyOf } from '../access/trigger-auth.ts'
import { emailConfirmed } from '../auth/confirm-email.ts'
import { principalOf } from '../auth/session.ts'
import type { SellerDetails } from '../config.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { checkBilling, GST_STATES, sellerStateOf } from '../payments/gst.ts'
import { invoiceStatusOf, listInvoices, readInvoice } from '../payments/invoice.ts'
import { renderInvoicePdf } from '../payments/invoice-pdf.ts'
import {
  addBilling,
  createCreditOrder,
  createOrder,
  OrderError,
  readCatalogue,
  readOrder,
  settleOrder,
} from '../payments/orders.ts'
import { indiaDate, PricingError, selectionSchema } from '../payments/pricing.ts'
import { creditView, readCredit, STARTING_CREDIT_INR, TOP_UP_AMOUNTS_INR } from '../spending/credit.ts'
import { monthBounds } from '../spending/ledger.ts'
import { limitsFor, usedIn } from '../spending/limits.ts'
import { boughtPlatforms, boughtSelection } from './accounts.ts'
import type { PaymentProvider } from '../payments/provider.ts'
import { inputOf, validate } from '../validate.ts'

export interface CheckoutRouteDeps {
  pool: Pool
  audit: AuditSink
  now: () => Date
  // Unset: payments are not set up, the shop shows prices and the order is refused.
  provider: PaymentProvider | null
  // The seller on tax invoices (SELLER_LEGAL_NAME, SELLER_ADDRESS); unset, no tax invoice is made.
  seller?: SellerDetails | null
  logger?: { warn(obj: object, msg?: string): void }
  // Set where a sign-up has to confirm its email address before paying.
  confirmEmail?: boolean
  // Off until the platform can run ads (owner, 29 Dec 2026). Orders already paid keep what they bought.
  paidAds?: boolean
}

const brandParams = z.strictObject({ brandId: z.uuid() })
const orderParams = z.strictObject({ brandId: z.uuid(), orderId: z.uuid() })
// The customer's invoice details: the state is the place of supply; the GSTIN is optional, and so are the legal name
// and address without one. checkBilling checks them again in plain words.
const billingBody = z.strictObject({
  stateCode: z.string().max(2),
  gstin: z.string().max(30).optional(),
  legalName: z.string().max(200).optional(),
  address: z.string().max(500).optional(),
  // A Special Economic Zone unit or developer: taxed as IGST.
  sez: z.boolean().optional(),
})
const orderBody = z.strictObject({
  selection: selectionSchema,
  acceptedTerms: z.literal(true),
  billing: billingBody,
})
const creditOrderBody = z.strictObject({
  amountInr: z.union(TOP_UP_AMOUNTS_INR.map((n) => z.literal(n))),
  acceptedTerms: z.literal(true),
  billing: billingBody,
})
const confirmBody = z.strictObject({
  paymentId: z.string().min(1).max(100),
  signature: z.string().min(1).max(200),
})

// Razorpay's webhook, as far as the checkout needs it: a payment that was captured, for one of our orders.
const webhookBody = z.object({
  event: z.string(),
  payload: z
    .object({
      payment: z
        .object({
          entity: z.object({
            id: z.string(),
            order_id: z.string().nullable().optional(),
            amount: z.number().int(),
            method: z.string().nullable().optional(),
          }),
        })
        .optional(),
    })
    .optional(),
})

function refuse(error: unknown): never {
  if (error instanceof PricingError) throw new AppError(422, error.code, error.message)
  if (error instanceof OrderError) throw new AppError(error.status, error.code, error.message)
  throw error
}

export function registerCheckoutRoutes(table: RouteTable, deps: CheckoutRouteDeps): void {
  const seller = deps.seller ?? null
  const orderDeps = deps.provider
    ? { pool: deps.pool, provider: deps.provider, audit: deps.audit, now: deps.now, seller }
    : null

  table.add({
    method: 'get',
    path: '/brands/:brandId/shop',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'What can be bought, at what price, with tax, and whether payments are set up',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const out = await withBrand(deps.pool, brandId, async (client) => {
          const cat = await readCatalogue(client)
          const brand = await client.query<{ name: string; self_serve: boolean; site_url: string | null }>(
            `select name, self_serve, site_url from app.brand where id = $1`,
            [brandId],
          )
          const bought = await client.query<{ service_key: string }>(
            `select service_key from app.brand_service
              where brand_id = $1 and state <> 'ended' and (period_end is null or period_end >= $2::date)`,
            [brandId, indiaDate(deps.now())],
          )
          const running = await boughtPlatforms(client, brandId)
          return { cat, brand: brand.rows[0], bought: bought.rows.map((r) => r.service_key), running }
        })
        res.json({
          brandName: out.brand?.name ?? '',
          siteUrl: out.brand?.site_url ?? null,
          // What the customer already chose and pays for on each platform, so the screens can say so.
          running: out.running.map((p) => ({
            key: p.key,
            organic: p.organic,
            paid: p.paid,
            adCapInr: p.adCapInr ?? 0,
          })),
          selfServe: out.brand?.self_serve ?? false,
          gstPercent: out.cat.gstPercent,
          // The seller's state (from its GSTIN), so the pay screen can show CGST and SGST or IGST; null when unset.
          sellerStateCode: sellerStateOf(out.cat.sellerGstin),
          states: GST_STATES,
          payments: deps.provider ? deps.provider.mode : 'off',
          paidAds: deps.paidAds === true,
          services: out.cat.services.map((s) => ({
            key: s.key,
            name: s.name,
            plain: s.plain,
            priceInrMicros: s.priceInrMicros === null ? null : s.priceInrMicros.toString(),
            bought: out.bought.includes(s.key),
          })),
        })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/orders',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Price the chosen services on the server and open an order with the payment provider',
    handlers: [
      validate({ params: brandParams, body: orderBody }),
      async (_req, res) => {
        if (!orderDeps) throw new AppError(503, 'payments_off', 'Payments are not set up yet.')
        const { brandId } = brandContextOf(res)
        const { body } = inputOf<{ body: z.infer<typeof orderBody> }>(res)
        if (deps.paidAds !== true && body.selection.platforms.some((p) => p.paid))
          throw new AppError(
            422,
            'paid_ads_not_sold',
            'Paid ads are not on sale yet. Choose posts for each platform.',
          )
        await mayPay(principalOf(res).userId)
        try {
          const made = await createOrder(
            orderDeps,
            brandId,
            principalOf(res).userId,
            body.selection,
            checkBilling(body.billing),
          )
          res.status(201).json(reply(made))
        } catch (error) {
          refuse(error)
        }
      },
    ],
  })

  // An order waiting to be paid reads the same, whichever kind it is.
  const reply = (made: Awaited<ReturnType<typeof createOrder>>) => ({
    orderId: made.orderId,
    provider: made.provider,
    providerOrderId: made.providerOrderId,
    keyId: made.keyId,
    amountPaise: made.amountPaise,
    lines: made.quote.lines.map((l) => ({
      serviceKey: l.serviceKey,
      label: l.label,
      amountInrMicros: l.amountInrMicros.toString(),
    })),
    subtotalInrMicros: made.quote.subtotalInrMicros.toString(),
    gstPercent: made.quote.gstPercent,
    gstInrMicros: made.quote.gstInrMicros.toString(),
    totalInrMicros: made.quote.totalInrMicros.toString(),
  })
  const mayPay = async (userId: string) => {
    if (deps.confirmEmail && !(await emailConfirmed(deps.pool, userId)))
      throw new AppError(
        409,
        'email_unconfirmed',
        'Confirm your email address before you pay. Open the link we sent to it.',
      )
  }

  table.add({
    method: 'get',
    path: '/brands/:brandId/credit',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'The AI credit balance, what can be added to it and the invoice details last used',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        res.json(
          await withBrand(deps.pool, brandId, async (client) => {
            const cat = await readCatalogue(client)
            const brand = await client.query<{ name: string; self_serve: boolean }>(
              `select name, self_serve from app.brand where id = $1`,
              [brandId],
            )
            const limits = await limitsFor(client, brandId)
            const waiting = await client.query<{ n: number; micros: string }>(
              `select count(*)::int as n, coalesce(sum(amount_inr_micros), 0)::text as micros
                 from app.estimate where brand_id = $1 and state = 'waiting'`,
              [brandId],
            )
            const last = await client.query<{
              state_code: string | null
              gstin: string | null
              legal_name: string | null
              address: string | null
              sez: boolean
            }>(
              `select customer_state_code as state_code, customer_gstin as gstin,
                      customer_legal_name as legal_name, customer_address as address, customer_sez as sez
                 from app.checkout_order where brand_id = $1 and state = 'paid'
                order by paid_at desc, id desc limit 1`,
              [brandId],
            )
            const billed = last.rows[0]
            // The month's AI limit still applies to credit just added: what it is, and what it leaves. With no AI
            // content yet, the first top up brings the starting limit.
            const now = deps.now()
            const { from, to } = monthBounds(now)
            const limitInr = limits?.ai?.limitInr ?? STARTING_CREDIT_INR
            const left = BigInt(limitInr) * 1_000_000n - (await usedIn(client, brandId, from, to)).aiInrMicros
            return {
              monthLimit: limits ? { limitInr, leftInrMicros: String(left < 0n ? 0n : left) } : null,
              brandName: brand.rows[0]?.name ?? '',
              credit: limits?.ai ? creditView(await readCredit(client, brandId, now)) : null,
              waiting: { count: waiting.rows[0]!.n, inrMicros: waiting.rows[0]!.micros },
              amountsInr: [...TOP_UP_AMOUNTS_INR],
              canTopUp:
                brand.rows[0]?.self_serve === true && (await boughtSelection(client, brandId)) !== null,
              payments: deps.provider ? deps.provider.mode : 'off',
              gstPercent: cat.gstPercent,
              sellerStateCode: sellerStateOf(cat.sellerGstin),
              states: GST_STATES,
              billing: billed?.state_code
                ? {
                    stateCode: billed.state_code,
                    gstin: billed.gstin,
                    legalName: billed.legal_name,
                    address: billed.address,
                    sez: billed.sez,
                  }
                : null,
            }
          }),
        )
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/credit-orders',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'Open an order with the payment provider to top up AI credit by one of the offered amounts',
    handlers: [
      validate({ params: brandParams, body: creditOrderBody }),
      async (_req, res) => {
        if (!orderDeps) throw new AppError(503, 'payments_off', 'Payments are not set up yet.')
        const { brandId } = brandContextOf(res)
        const { body } = inputOf<{ body: z.infer<typeof creditOrderBody> }>(res)
        await mayPay(principalOf(res).userId)
        try {
          const made = await createCreditOrder(
            orderDeps,
            brandId,
            principalOf(res).userId,
            body.amountInr,
            checkBilling(body.billing),
          )
          res.status(201).json(reply(made))
        } catch (error) {
          refuse(error)
        }
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/orders/:orderId',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'One order with its lines, totals and, once paid, its invoice number and period',
    handlers: [
      validate({ params: orderParams }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const { params } = inputOf<{ params: z.infer<typeof orderParams> }>(res)
        const order = await withBrand(deps.pool, brandId, (client) =>
          readOrder(client, brandId, params.orderId),
        )
        if (!order) throw new AppError(404, 'not_found', 'There is nothing at this address.')
        res.json({
          ...order,
          invoiceStatus:
            order.state === 'paid'
              ? invoiceStatusOf(
                  { stateCode: order.billing.state?.code ?? null, split: order.tax !== null },
                  seller,
                )
              : null,
        })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/invoices',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'The tax invoices of the business, newest first, and whether each can be downloaded',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const items = await withBrand(deps.pool, brandId, (client) => listInvoices(client, brandId, seller))
        res.json({ items, states: GST_STATES })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/orders/:orderId/invoice',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'The GST tax invoice of a paid order, as a PDF to download',
    handlers: [
      validate({ params: orderParams }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const { params } = inputOf<{ params: z.infer<typeof orderParams> }>(res)
        const found = await withBrand(deps.pool, brandId, (client) =>
          readInvoice(client, brandId, params.orderId, seller),
        )
        if (!found) throw new AppError(404, 'not_found', 'There is nothing at this address.')
        if (found.status === 'needs_state') {
          throw new AppError(409, 'state_needed', 'Add your state to get this invoice.')
        }
        if (!found.data) {
          // The ids only: the log never carries the customer's details.
          deps.logger?.warn(
            { event: 'invoice_not_set_up', order: params.orderId, seller: seller !== null },
            'tax invoice asked for before the seller details are set',
          )
          throw new AppError(409, 'invoice_not_set_up', 'Invoice details are being set up.')
        }
        const bytes = await renderInvoicePdf(found.data)
        res.status(200)
        res.set({
          'content-type': 'application/pdf',
          'content-disposition': `attachment; filename="invoice-${found.data.invoiceNo.replace(/[^A-Za-z0-9-]/g, '-')}.pdf"`,
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end(Buffer.from(bytes))
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/orders/:orderId/billing',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary:
      'Give the state (and optionally GSTIN, legal name, address) for an order paid before checkout asked',
    handlers: [
      validate({ params: orderParams, body: billingBody }),
      async (_req, res) => {
        const { brandId } = brandContextOf(res)
        const { params, body } = inputOf<{
          params: z.infer<typeof orderParams>
          body: z.infer<typeof billingBody>
        }>(res)
        let billing
        try {
          billing = checkBilling(body)
        } catch (error) {
          refuse(error)
        }
        const actor = principalOf(res).userId
        const done = await withBrand(deps.pool, brandId, async (client) => {
          const result = await addBilling(client, brandId, params.orderId, billing, seller)
          if (result === 'added') {
            await deps.audit.record(
              {
                action: 'order.billing_added',
                actor,
                brandId,
                subject: params.orderId,
                outcome: 'success',
                detail: { state: billing.stateCode, gstin: billing.gstin !== null, sez: billing.sez },
              },
              client,
            )
          }
          return result
        }).catch(refuse)
        if (done === 'not_found') throw new AppError(404, 'not_found', 'There is nothing at this address.')
        if (done === 'already_set') {
          throw new AppError(409, 'billing_set', 'This invoice already has its details.')
        }
        res.json({ status: 'added' })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/orders/:orderId/confirm',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: 'The browser reports a finished payment; the provider’s signature proves it settled this order',
    handlers: [
      validate({ params: orderParams, body: confirmBody }),
      async (_req, res) => {
        if (!orderDeps) throw new AppError(503, 'payments_off', 'Payments are not set up yet.')
        const { brandId } = brandContextOf(res)
        const { params, body } = inputOf<{
          params: z.infer<typeof orderParams>
          body: z.infer<typeof confirmBody>
        }>(res)
        const order = await withBrand(deps.pool, brandId, (client) =>
          readOrder(client, brandId, params.orderId),
        )
        if (!order) throw new AppError(404, 'not_found', 'There is nothing at this address.')
        if (
          !orderDeps.provider.verifyPayment({
            orderId: order.providerOrderId,
            paymentId: body.paymentId,
            signature: body.signature,
          })
        ) {
          throw new AppError(400, 'bad_signature', 'The payment could not be confirmed.')
        }
        const done = await settleOrder(orderDeps, {
          providerOrderId: order.providerOrderId,
          providerPaymentId: body.paymentId,
          method: null,
          paidPaise: null,
        })
        res.json({ status: done.status })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/orders/:orderId/stand-in-pay',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary:
      'Test sites only: pay an order with the stand-in provider (no money moves; refused for the real provider)',
    handlers: [
      validate({ params: orderParams }),
      async (_req, res) => {
        if (!orderDeps || orderDeps.provider.mode !== 'stand_in') {
          throw new AppError(409, 'not_stand_in', 'This site takes real payments only.')
        }
        const { brandId } = brandContextOf(res)
        const { params } = inputOf<{ params: z.infer<typeof orderParams> }>(res)
        const order = await withBrand(deps.pool, brandId, (client) =>
          readOrder(client, brandId, params.orderId),
        )
        if (!order) throw new AppError(404, 'not_found', 'There is nothing at this address.')
        const done = await settleOrder(orderDeps, {
          providerOrderId: order.providerOrderId,
          providerPaymentId: `pay_standin_${order.id}`,
          method: 'test payment',
          paidPaise: null,
        })
        res.json({ status: done.status })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/webhooks/razorpay',
    access: { kind: 'webhook' },
    summary:
      'Razorpay tells us a payment was captured; the signature over the exact bytes proves it is Razorpay',
    handlers: [
      async (req, res) => {
        const provider = deps.provider
        const raw = rawBodyOf(req.body)
        const signature = req.headers['x-razorpay-signature']
        if (
          !provider ||
          provider.mode !== 'razorpay' ||
          typeof signature !== 'string' ||
          !provider.verifyWebhook(raw, signature)
        ) {
          deps.logger?.warn({ event: 'webhook_refused' }, 'payment webhook refused')
          throw new AppError(400, 'webhook_refused', 'This call was refused.')
        }
        let json: unknown
        try {
          json = JSON.parse(raw.toString('utf8'))
        } catch {
          throw new AppError(400, 'invalid_json', 'The request body is not valid JSON.')
        }
        const parsed = webhookBody.safeParse(json)
        const payment = parsed.success ? parsed.data.payload?.payment?.entity : undefined
        // Only a captured payment for one of our orders matters; anything else is acknowledged and ignored so the
        // provider does not keep retrying it.
        if (
          !parsed.success ||
          !payment?.order_id ||
          !['payment.captured', 'order.paid'].includes(parsed.data.event)
        ) {
          res.json({ ignored: true })
          return
        }
        const done = await settleOrder(
          { pool: deps.pool, provider, audit: deps.audit, now: deps.now },
          {
            providerOrderId: payment.order_id,
            providerPaymentId: payment.id,
            method: payment.method ?? null,
            paidPaise: payment.amount,
          },
        )
        res.json({ status: done.status })
      },
    ],
  })
}
