import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withBrand } from '@mkt/db'
import { readInvoice } from '../src/payments/invoice.ts'
import { StandInProvider } from '../src/payments/provider.ts'
import { recordSpend, spendGate } from '../src/spending/ledger.ts'
import { NOW, api, cast, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

// AI credit is prepaid: paid once, used up as things are made, topped up when the customer chooses.

let stack: Stack
let c: Cast
let clock = NOW
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const inr = (n: number) => BigInt(n) * 1_000_000n
const selection = {
  services: ['seo'],
  platforms: [{ key: 'meta', organic: true, paid: false }],
  content: 'ai',
  aiCapInr: 6000,
  aiTools: ['canva'],
}
const billing = { stateCode: '27' }
// Made up, as every name and GSTIN here is.
const SELLER = { legalName: 'Example Seller Private Limited', addressLines: ['1 Test Road'] }

async function buy(who: Cast, choice: object = selection): Promise<string> {
  const made = await who.admin.request('POST', api(who.brandId, '/orders'), {
    body: { selection: choice, acceptedTerms: true, billing },
  })
  expect(made.status).toBe(201)
  await who.admin.request('POST', api(who.brandId, `/orders/${made.json.orderId}/stand-in-pay`))
  return made.json.orderId
}
const topUp = (who: Cast, amountInr: number, extra: object = {}) =>
  who.admin.request('POST', api(who.brandId, '/credit-orders'), {
    body: { amountInr, acceptedTerms: true, billing, ...extra },
  })
async function paidTopUp(who: Cast, amountInr: number): Promise<string> {
  const made = await topUp(who, amountInr)
  expect(made.status).toBe(201)
  await who.admin.request('POST', api(who.brandId, `/orders/${made.json.orderId}/stand-in-pay`))
  return made.json.orderId
}
const spending = async (who: Cast = c) => (await who.admin.request('GET', api(who.brandId, '/spending'))).json
const gate = (who: Cast, rupees: number) =>
  withBrand(stack.appPool, who.brandId, (client) =>
    spendGate(client, who.brandId, { kind: 'ai', source: 'platform', amountInrMicros: inr(rupees) }, clock),
  )
const spend = (who: Cast, rupees: number) =>
  withBrand(stack.appPool, who.brandId, (client) =>
    recordSpend(client, who.brandId, { kind: 'ai', source: 'platform', amountInrMicros: inr(rupees) }, clock),
  )
async function selfServe(tag: string): Promise<Cast> {
  const made = await cast(stack, tag)
  await q('update app.brand set self_serve = true where id = $1', [made.brandId])
  return made
}

beforeAll(async () => {
  stack = await createStack({
    realAudit: true,
    withQueue: true,
    payments: new StandInProvider(),
    clock: { now: () => clock },
    seller: SELLER,
  })
  await q(`update app.platform_setting set value = '29AAAAA0000A1ZY' where key = 'gstin'`)
  c = await selfServe('cr')
  await buy(c)
}, 120_000)
afterAll(async () => stack?.close())

describe('AI credit', () => {
  it('starts at 1,000 rupees, which the order gives as a balance', async () => {
    const shop = (await c.admin.request('GET', api(c.brandId, '/shop'))).json
    expect(shop.services.find((s: { key: string }) => s.key === 'content').priceInrMicros).toBe('1000000000')
    expect((await spending()).credit).toEqual({
      balanceInrMicros: '1000000000',
      addedInrMicros: '1000000000',
      expires: { on: '2027-10-20', amountInrMicros: '1000000000' },
      lowBelowInr: 200,
    })
  })

  it('is used up as things are made, and does not come back with a new month', async () => {
    await spend(c, 900)
    clock = new Date('2026-11-05T06:00:00Z')
    expect((await spending()).credit.balanceInrMicros).toBe('100000000')
    // the monthly limit (6,000) has nothing used this month, yet only 100 rupees of credit is left
    expect(await gate(c, 100)).toEqual({ ok: true })
    expect(await gate(c, 110)).toMatchObject({
      ok: false,
      reason: 'no_credit',
      balanceInrMicros: inr(100),
    })
  })

  it('warns once when the balance falls below 200 rupees', async () => {
    const view = await spending()
    expect(view.alerts.filter((a: { kind: string }) => a.kind === 'lowCredit')).toEqual([])
    await spend(c, 10)
    await spend(c, 10)
    const after = await spending()
    expect(after.alerts.filter((a: { kind: string }) => a.kind === 'lowCredit')).toMatchObject([
      { limit: 'ai' },
    ])
    expect(after.credit.balanceInrMicros).toBe('80000000')
  })

  it('refuses a yes on a price the credit cannot pay', async () => {
    const idea = (
      await q(
        `insert into app.idea (brand_id, kind, request, source, state, result, finished_at)
         values ($1, 'video_script', 'A reel', 'customer', 'ready', $2::jsonb, now()) returning id`,
        [
          c.brandId,
          JSON.stringify({
            kind: 'video_script',
            found: ['Gift boxes sell before Sankranti.'],
            angle: 'Homemade taste.',
            title: 'Gift box reel',
            scenes: [0, 10, 20].map((from) => ({
              from,
              to: from + 10,
              see: 'Hands break a laddoo in half.',
              say: { mode: 'text', text: 'Made the way Aaji made it.' },
            })),
            caption: 'Order your gift box today.',
            hashtags: ['#MakarSankranti'],
            sources: [],
            searches: 1,
          }),
        ],
      )
    )[0].id as string
    const asked = await c.admin.request('POST', api(c.brandId, `/ideas/${idea}/make`), {
      body: { method: 'ai_video' },
    })
    expect(asked.json).toMatchObject({ estimateId: expect.any(String) })
    const listed = (await c.admin.request('GET', api(c.brandId, '/estimates'))).json
    expect(listed.credit.balanceInrMicros).toBe('80000000')
    const yes = await c.admin.request('POST', api(c.brandId, `/estimates/${asked.json.estimateId}/approve`))
    expect(yes.status).toBe(409)
    expect(yes.json.error.code).toBe('no_credit')
    expect(yes.json.error.message).toContain('Top up')
  })

  it('is topped up by its own order: the balance grows and what was bought stays as it was', async () => {
    const services = (await c.admin.request('GET', api(c.brandId, '/services'))).json.items
    const limits = (await spending()).limits
    const orderId = await paidTopUp(c, 3000)
    const after = await spending()
    expect(after.credit.balanceInrMicros).toBe('3080000000')
    expect(after.limits).toEqual(limits)
    expect((await c.admin.request('GET', api(c.brandId, '/services'))).json.items).toEqual(services)
    const order = (await c.admin.request('GET', api(c.brandId, `/orders/${orderId}`))).json
    expect(order).toMatchObject({
      state: 'paid',
      subtotalInrMicros: '3000000000',
      totalInrMicros: '3540000000',
      periodStart: null,
      periodEnd: null,
    })
    expect(order.lines).toEqual([
      { serviceKey: 'content', label: 'AI content credit', amountInrMicros: '3000000000' },
    ])
    const invoices = (await c.admin.request('GET', api(c.brandId, '/invoices'))).json.items
    expect(invoices.map((i: { orderId: string }) => i.orderId)).toContain(orderId)
    expect(await gate(c, 110)).toEqual({ ok: true })
  })

  it('gives the top up screen the balance, the amounts and the last invoice details', async () => {
    const res = await c.admin.request('GET', api(c.brandId, '/credit'))
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({
      amountsInr: [1000, 3000, 6000],
      canTopUp: true,
      payments: 'stand_in',
      gstPercent: 18,
      credit: { balanceInrMicros: '3080000000' },
      waiting: { count: 1, inrMicros: '450000000' },
      billing: { stateCode: '27', gstin: null, legalName: null, address: null, sez: false },
    })
    expect((await c.viewer.request('GET', api(c.brandId, '/credit'))).status).toBe(403)
    expect((await c.stranger.request('GET', api(c.brandId, '/credit'))).status).toBe(404)
  })

  it('takes only the offered amounts, with the terms accepted, from a business that has ordered', async () => {
    expect((await topUp(c, 500)).status).toBe(400)
    expect((await topUp(c, 1000, { acceptedTerms: false })).status).toBe(400)
    expect(
      (
        await c.viewer.request('POST', api(c.brandId, '/credit-orders'), {
          body: { amountInr: 1000, acceptedTerms: true, billing },
        })
      ).status,
    ).toBe(403)
    const none = await selfServe('cr-none')
    const early = await topUp(none, 1000)
    expect(early.status).toBe(409)
    expect(early.json.error.code).toBe('order_first')
    expect((await none.admin.request('GET', api(none.brandId, '/credit'))).json.canTopUp).toBe(false)
  })

  it('switches AI making on for a business that ordered with its own pictures', async () => {
    const own = await selfServe('cr-own')
    await buy(own, { ...selection, content: 'own', aiCapInr: undefined, aiTools: [] })
    expect((await spending(own)).credit).toBeNull()
    await paidTopUp(own, 1000)
    const view = await spending(own)
    expect(view.credit.balanceInrMicros).toBe('1000000000')
    expect(view.limits.ai.limitInr).toBe(1000)
    expect(await gate(own, 10)).toEqual({ ok: true })
  })

  it('lets only one of two things made at once through the month’s limit', async () => {
    const two = await selfServe('cr-two')
    await buy(two, { ...selection, aiCapInr: 100 })
    const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
    const make = (holdMs: number) =>
      withBrand(stack.appPool, two.brandId, async (client) => {
        const input = { kind: 'ai' as const, source: 'platform' as const, amountInrMicros: inr(60) }
        const answer = await spendGate(client, two.brandId, input, clock)
        if (answer.ok) await recordSpend(client, two.brandId, input, clock)
        await pause(holdMs)
        return answer.ok
      })
    // The second asks while the first is still open: it must wait, then see what the first spent.
    const first = make(1500)
    await pause(500)
    const second = make(0)
    expect(await Promise.all([first, second])).toEqual([true, false])
  })

  it('tells the top up screen the month’s limit, which a top up does not raise', async () => {
    const low = await selfServe('cr-limit')
    await buy(low, { ...selection, aiCapInr: 500 })
    await spend(low, 100)
    const read = async () => (await low.admin.request('GET', api(low.brandId, '/credit'))).json
    expect((await read()).monthLimit).toEqual({ limitInr: 500, leftInrMicros: '400000000' })
    await paidTopUp(low, 3000)
    expect((await read()).monthLimit).toEqual({ limitInr: 500, leftInrMicros: '400000000' })
  })

  it('marks the credit line on its invoice, which is not a month of service', async () => {
    const inv = await selfServe('cr-inv')
    await buy(inv)
    const orderId = await paidTopUp(inv, 3000)
    const read = await withBrand(stack.appPool, inv.brandId, (client) =>
      readInvoice(client, inv.brandId, orderId, SELLER),
    )
    expect(read?.data?.lines).toEqual([
      { label: 'AI content credit', amountInrMicros: inr(3000), credit: true },
    ])
  })

  it('gives the account page the credit left, to those who see money', async () => {
    const acc = await selfServe('cr-acc')
    await buy(acc)
    await spend(acc, 80)
    const read = async (who: 'admin' | 'viewer') =>
      (await acc[who].request('GET', api(acc.brandId, '/services'))).json.aiCreditInrMicros
    expect(await read('admin')).toBe('920000000')
    expect(await read('viewer')).toBeNull()
  })
})
