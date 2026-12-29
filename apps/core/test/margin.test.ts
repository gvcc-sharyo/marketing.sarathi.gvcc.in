import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { RUNWAY_CLIP_INR } from '../src/estimates/prices.ts'
import { IDEAS_PER_MONTH } from '../src/ideas/service.ts'
import {
  CLIP_COST_INR,
  floorPriceInr,
  IDEAS_COSTED,
  MIN_MARGIN_PERCENT,
  MONTHLY_COST_INR,
  PAYMENT_FEE_PERCENT,
} from '../src/payments/margin.ts'
import { StandInProvider } from '../src/payments/provider.ts'
import { NOW, api, cast, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

describe('the least a thing may be sold for', () => {
  it('leaves the margin after the cost and the payment fee, rounded up to a whole rupee', () => {
    expect(MIN_MARGIN_PERCENT).toBe(20)
    expect(floorPriceInr(0)).toBe(0)
    expect(floorPriceInr(77)).toBe(100)
    expect(floorPriceInr(78)).toBe(102)
    for (const cost of [1, 47, 651, 10_000]) {
      const price = floorPriceInr(cost)
      const left = price - cost - (price * PAYMENT_FEE_PERCENT) / 100
      expect(left / price).toBeGreaterThanOrEqual(MIN_MARGIN_PERCENT / 100)
    }
  })

  it('counts as many ideas requests as a month allows, and no clip is priced under it', () => {
    expect(IDEAS_COSTED).toBe(IDEAS_PER_MONTH)
    expect(RUNWAY_CLIP_INR).toBeGreaterThanOrEqual(floorPriceInr(CLIP_COST_INR))
  })
})

describe('nothing is sold below the margin', () => {
  let stack: Stack
  let c: Cast
  beforeAll(async () => {
    stack = await createStack({ payments: new StandInProvider(), clock: { now: () => NOW } })
    c = await cast(stack, 'mg')
    await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c.brandId])
  })
  afterAll(async () => stack?.close())

  const seo = async (rupees: number) => {
    await stack.db.admin.query(`update app.service set price_inr_micros = $1 where key = 'seo'`, [
      rupees * 1_000_000,
    ])
    const shop = await c.admin.request('GET', api(c.brandId, '/shop'))
    const order = await c.admin.request('POST', api(c.brandId, '/orders'), {
      body: {
        selection: { services: ['seo'], platforms: [], content: 'own', aiTools: [] },
        acceptedTerms: true,
        billing: { stateCode: '27' },
      },
    })
    const row = shop.json.services.find((s: { key: string }) => s.key === 'seo')
    return { price: row.priceInrMicros, order: order.status, code: order.json.error?.code }
  }

  it('every price in the catalogue as set up is at or above the floor for what it costs', async () => {
    const rows = await stack.db.admin.query<{ key: string; price: string }>(
      `select key, price_inr_micros::text as price from app.service
        where price_inr_micros is not null and key <> 'content'`,
    )
    expect(rows.rows.length).toBeGreaterThan(0)
    for (const { key, price } of rows.rows) {
      expect(MONTHLY_COST_INR[key], `no cost recorded for ${key}`).toBeDefined()
      expect(Number(price) / 1_000_000, key).toBeGreaterThanOrEqual(floorPriceInr(MONTHLY_COST_INR[key]!))
    }
  })

  it('a service priced under its floor is not on sale; at the floor it is', async () => {
    const floor = floorPriceInr(MONTHLY_COST_INR.seo!)
    expect(await seo(floor - 1)).toEqual({ price: null, order: 422, code: 'not_for_sale' })
    expect(await seo(floor)).toEqual({ price: String(floor * 1_000_000), order: 201, code: undefined })
  })
})
