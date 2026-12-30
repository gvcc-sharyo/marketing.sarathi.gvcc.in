import { TERMS_VERSION } from '@mkt/shared'
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { RazorpayProvider, StandInProvider } from '../src/payments/provider.ts'
import { NOW, api, cast, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

const keys = {
  keyId: 'rzp_test_abcdefgh12',
  keySecret: 'key-secret-value',
  webhookSecret: 'hook-secret-value',
}
let opened = 0
const razor = new RazorpayProvider(keys, async () => {
  opened += 1
  return new Response(JSON.stringify({ id: `order_test${opened}` }), { status: 200 })
})
const selection = {
  services: ['seo', 'geo'],
  platforms: [
    { key: 'meta', organic: true, paid: true, adCapInr: 20000 },
    { key: 'linkedin', organic: true, paid: false },
  ],
  content: 'both',
  aiTools: ['canva', 'runway'],
}
const billing = { stateCode: '27' }
const place = (who: Cast['admin'], brandId: string, extra: object = {}) =>
  who.request('POST', api(brandId, '/orders'), {
    body: { selection, acceptedTerms: true, billing, ...extra },
  })

describe('shop and checkout with Razorpay', () => {
  let stack: Stack
  let c: Cast
  beforeAll(async () => {
    stack = await createStack({ realAudit: true, payments: razor, paidAds: true, clock: { now: () => NOW } })
    c = await cast(stack, 'co')
    await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c.brandId])
  })
  afterAll(async () => stack?.close())

  it('shows the shop to the customer with prices, tax and the payments mode, and never to a stranger or a viewer', async () => {
    const res = await c.admin.request('GET', api(c.brandId, '/shop'))
    expect(res.status).toBe(200)
    expect(res.json.gstPercent).toBe(18)
    expect(res.json.payments).toBe('razorpay')
    expect(res.json.paidAds).toBe(true)
    const seo = res.json.services.find((s: { key: string }) => s.key === 'seo')
    expect(seo).toMatchObject({ name: 'SEO', priceInrMicros: '6000000000', bought: false })
    expect((await c.viewer.request('GET', api(c.brandId, '/shop'))).status).toBe(403)
    expect((await c.stranger.request('GET', api(c.brandId, '/shop'))).status).toBe(404)
  })

  it('prices the order on the server, whatever the browser says, and needs the terms accepted', async () => {
    const forged = await c.admin.request('POST', api(c.brandId, '/orders'), {
      body: { selection, acceptedTerms: true, billing, totalInrMicros: '1' },
    })
    expect(forged.status).toBe(400)
    const noTerms = await c.admin.request('POST', api(c.brandId, '/orders'), {
      body: { selection, acceptedTerms: false, billing },
    })
    expect(noTerms.status).toBe(400)
    // the state is the place of supply on the invoice: no order without it
    const noState = await c.admin.request('POST', api(c.brandId, '/orders'), {
      body: { selection, acceptedTerms: true },
    })
    expect(noState.status).toBe(400)
    const made = await place(c.admin, c.brandId)
    expect(made.status).toBe(201)
    expect(made.json.totalInrMicros).toBe('22420000000')
    // the record of the order says which wording of the terms was ticked
    const accepted = await stack.db.admin.query(
      `select to_jsonb(e)::text as entry from audit.log e where chain_key = $1 and action = 'order.created'`,
      [c.brandId],
    )
    expect(accepted.rows.at(-1).entry).toContain(TERMS_VERSION)
    expect(made.json.amountPaise).toBe(2_242_000)
    expect(made.json.keyId).toBe(keys.keyId)
    expect(made.json.providerOrderId).toMatch(/^order_test/)
    // nothing is bought until it is paid
    const services = await c.admin.request('GET', api(c.brandId, '/services'))
    expect(services.json.items).toEqual([])
  })

  it('refuses an empty order and a business that is not self-serve', async () => {
    const empty = await c.admin.request('POST', api(c.brandId, '/orders'), {
      body: {
        selection: { services: [], platforms: [], content: 'own', aiTools: [] },
        acceptedTerms: true,
        billing,
      },
    })
    expect(empty.status).toBe(422)
    expect(empty.json.error.code).toBe('empty_order')
    const other = await cast(stack, 'ns')
    const res = await place(other.admin, other.brandId)
    expect(res.status).toBe(409)
    expect(res.json.error.code).toBe('not_self_serve')
  })

  it('refuses a confirmation whose signature is wrong and keeps the order unpaid', async () => {
    const made = (await place(c.admin, c.brandId)).json
    const bad = await c.admin.request('POST', api(c.brandId, `/orders/${made.orderId}/confirm`), {
      body: { paymentId: 'pay_1', signature: 'deadbeef' },
    })
    expect(bad.status).toBe(400)
    const order = await c.admin.request('GET', api(c.brandId, `/orders/${made.orderId}`))
    expect(order.json.state).toBe('created')
    expect(order.json.invoiceNo).toBeNull()
  })

  let paidOrderId = ''
  it('marks the order paid on a right signature: invoice number, period, and the services now exist', async () => {
    const made = (await place(c.admin, c.brandId)).json
    paidOrderId = made.orderId
    const sig = createHmac('sha256', keys.keySecret).update(`${made.providerOrderId}|pay_ok1`).digest('hex')
    const ok = await c.admin.request('POST', api(c.brandId, `/orders/${made.orderId}/confirm`), {
      body: { paymentId: 'pay_ok1', signature: sig },
    })
    expect(ok.status).toBe(200)
    expect(ok.json.status).toBe('paid')
    const order = (await c.admin.request('GET', api(c.brandId, `/orders/${made.orderId}`))).json
    expect(order).toMatchObject({
      state: 'paid',
      invoiceNo: 'INV/2627/000001',
      periodStart: '2026-10-20',
      periodEnd: '2026-11-19',
      totalInrMicros: '22420000000',
    })
    expect(order.lines.map((l: { serviceKey: string }) => l.serviceKey)).toEqual([
      'seo',
      'geo',
      'meta',
      'linkedin',
      'content',
    ])
    const services = (await c.admin.request('GET', api(c.brandId, '/services'))).json.items
    expect(services.map((s: { key: string; state: string }) => [s.key, s.state])).toEqual([
      ['seo', 'setting_up'],
      ['geo', 'setting_up'],
      ['meta', 'setting_up'],
      ['linkedin', 'setting_up'],
      ['content', 'setting_up'],
    ])
    expect(services[0].monthlyFeeInrMicros).toBe('6000000000')
    expect(services[4].monthlyFeeInrMicros).toBeNull()
    const audited = await stack.db.admin.query(
      `select action from audit.log where chain_key = $1 and action in ('order.created','order.paid') order by seq`,
      [c.brandId],
    )
    expect(audited.rows.map((r) => r.action)).toContain('order.paid')
    // The receipt email is queued with the payment, for the person who ordered, and only once.
    const mail = await stack.db.admin.query(
      `select user_id, kind, subject_kind, subject_id from app.notification where brand_id = $1 and kind = 'order_paid'`,
      [c.brandId],
    )
    expect(mail.rows).toEqual([
      { user_id: c.adminId, kind: 'order_paid', subject_kind: 'order', subject_id: made.orderId },
    ])
  })

  it('tells the shop what is already running on each platform, so the screens never contradict the purchase', async () => {
    const res = await c.admin.request('GET', api(c.brandId, '/shop'))
    expect(res.json.running).toEqual([
      { key: 'meta', organic: true, paid: true, adCapInr: 20000 },
      { key: 'linkedin', organic: true, paid: false, adCapInr: 0 },
    ])
    expect(res.json).toHaveProperty('siteUrl')
  })

  it('does not take a second payment for what is already running', async () => {
    const again = await place(c.admin, c.brandId)
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('already_bought')
  })

  it('treats the webhook as a safe repeat: the order was paid once, and a replay changes nothing', async () => {
    const order = (await c.admin.request('GET', api(c.brandId, `/orders/${paidOrderId}`))).json
    const body = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: 'pay_ok1', order_id: order.providerOrderId, amount: 2_242_000, method: 'upi' },
        },
      },
    })
    const sig = createHmac('sha256', keys.webhookSecret).update(body).digest('hex')
    const res = await stack.newClient().request('POST', '/api/v1/webhooks/razorpay', {
      raw: Buffer.from(body),
      origin: null,
      headers: { 'x-razorpay-signature': sig, 'content-type': 'application/json' },
    })
    expect(res.status).toBe(200)
    expect(res.json.status).toBe('already_paid')
    const count = await stack.db.admin.query(
      `select count(*)::int as n from app.payment where order_id = $1`,
      [paidOrderId],
    )
    expect(count.rows[0].n).toBe(1)
  })

  it('pays an order from the webhook alone when the browser never came back', async () => {
    const c2 = await cast(stack, 'wh')
    await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c2.brandId])
    const made = (await place(c2.admin, c2.brandId)).json
    const body = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: 'pay_wh1', order_id: made.providerOrderId, amount: 2_242_000, method: 'card' },
        },
      },
    })
    const sig = createHmac('sha256', keys.webhookSecret).update(body).digest('hex')
    const res = await stack.newClient().request('POST', '/api/v1/webhooks/razorpay', {
      raw: Buffer.from(body),
      origin: null,
      headers: { 'x-razorpay-signature': sig, 'content-type': 'application/json' },
    })
    expect(res.json.status).toBe('paid')
    const order = (await c2.admin.request('GET', api(c2.brandId, `/orders/${made.orderId}`))).json
    expect(order.state).toBe('paid')
    expect(order.method).toBe('card')
    expect(order.invoiceNo).toBe('INV/2627/000002')
  })

  it('refuses a webhook with a wrong signature, no signature, or an amount that is not the order', async () => {
    const c3 = await cast(stack, 'wx')
    await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c3.brandId])
    const made = (await place(c3.admin, c3.brandId)).json
    const body = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: { entity: { id: 'pay_x', order_id: made.providerOrderId, amount: 100, method: 'upi' } },
      },
    })
    const post = (signature?: string) =>
      stack.newClient().request('POST', '/api/v1/webhooks/razorpay', {
        raw: Buffer.from(body),
        origin: null,
        headers: {
          ...(signature ? { 'x-razorpay-signature': signature } : {}),
          'content-type': 'application/json',
        },
      })
    expect((await post('0'.repeat(64))).status).toBe(400)
    // no signature header: the request guard asks for an Origin, so it never reaches the handler
    expect((await post()).status).toBe(403)
    const right = createHmac('sha256', keys.webhookSecret).update(body).digest('hex')
    const res = await post(right)
    expect(res.json.status).toBe('amount_mismatch')
    const order = (await c3.admin.request('GET', api(c3.brandId, `/orders/${made.orderId}`))).json
    expect(order.state).toBe('created')
  })

  it('has no test-payment button for the real provider', async () => {
    const res = await c.admin.request('POST', api(c.brandId, `/orders/${paidOrderId}/stand-in-pay`))
    expect(res.status).toBe(409)
  })
})

describe('checkout on a test site without Razorpay keys', () => {
  let stack: Stack
  let c: Cast
  beforeAll(async () => {
    stack = await createStack({
      realAudit: true,
      payments: new StandInProvider(),
      paidAds: true,
      clock: { now: () => NOW },
    })
    c = await cast(stack, 'si')
    await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c.brandId])
  })
  afterAll(async () => stack?.close())

  it('pays with the stand-in and the result is the same as a real payment, with no money moved', async () => {
    expect((await c.admin.request('GET', api(c.brandId, '/shop'))).json.payments).toBe('stand_in')
    const made = (await place(c.admin, c.brandId)).json
    expect(made.provider).toBe('stand_in')
    expect(made.keyId).toBeNull()
    const paid = await c.admin.request('POST', api(c.brandId, `/orders/${made.orderId}/stand-in-pay`))
    expect(paid.json.status).toBe('paid')
    const order = (await c.admin.request('GET', api(c.brandId, `/orders/${made.orderId}`))).json
    expect(order).toMatchObject({ state: 'paid', method: 'test payment', provider: 'stand_in' })
    expect((await c.admin.request('GET', api(c.brandId, '/services'))).json.items).toHaveLength(5)
  })

  it('ignores the webhook entirely: the stand-in never answers to one', async () => {
    const res = await stack.newClient().request('POST', '/api/v1/webhooks/razorpay', {
      raw: Buffer.from('{}'),
      origin: null,
      headers: { 'x-razorpay-signature': 'a'.repeat(64) },
    })
    expect(res.status).toBe(400)
  })
})

describe('checkout with payments off', () => {
  it('shows prices and refuses the order', async () => {
    const stack = await createStack({ realAudit: true, clock: { now: () => NOW } })
    try {
      const c = await cast(stack, 'of')
      await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c.brandId])
      expect((await c.admin.request('GET', api(c.brandId, '/shop'))).json.payments).toBe('off')
      const res = await place(c.admin, c.brandId)
      expect(res.status).toBe(503)
      expect(res.json.error.code).toBe('payments_off')
    } finally {
      await stack.close()
    }
  })
})

describe('paid ads are not on sale until the platform can run them', () => {
  let stack: Stack
  let c: Cast
  beforeAll(async () => {
    stack = await createStack({ payments: new StandInProvider(), clock: { now: () => NOW } })
    c = await cast(stack, 'na')
    await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c.brandId])
  })
  afterAll(async () => stack?.close())

  it('says so in the shop, refuses an order that asks for them and opens none, and still sells posts', async () => {
    const shop = await c.admin.request('GET', api(c.brandId, '/shop'))
    expect(shop.json.paidAds).toBe(false)
    const refused = await place(c.admin, c.brandId)
    expect(refused.status).toBe(422)
    expect(refused.json.error.code).toBe('paid_ads_not_sold')
    const none = await stack.db.admin.query('select 1 from app.checkout_order where brand_id = $1', [
      c.brandId,
    ])
    expect(none.rowCount).toBe(0)
    const posts = {
      ...selection,
      platforms: selection.platforms.map((p) => ({ key: p.key, organic: true, paid: false })),
    }
    expect((await place(c.admin, c.brandId, { selection: posts })).status).toBe(201)
  })
})
