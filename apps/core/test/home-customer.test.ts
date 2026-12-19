import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { api, cast, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

// The extra part of Home that only a self-serve customer sees: the limit and what is not connected yet.

let stack: Stack
let c: Cast
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const selection = {
  services: ['seo'],
  platforms: [
    { key: 'meta', organic: true, paid: true, adCapInr: 20000 },
    { key: 'linkedin', organic: true, paid: false },
  ],
  content: 'ai',
  aiCapInr: 10000,
  aiTools: ['canva'],
}
const homeOf = async (who: Cast['admin']) => (await who.request('GET', api(c.brandId, '/home'))).json

describe('customer part of Home', () => {
  beforeAll(async () => {
    stack = await createStack({ realAudit: true })
    c = await cast(stack, 'hc')
  })
  afterAll(async () => stack?.close())

  it('is absent for a business that is not self-serve', async () => {
    expect((await homeOf(c.admin)).customer).toBeNull()
  })

  it('shows no limit and nothing to connect before an order is paid', async () => {
    await q('update app.brand set self_serve = true where id = $1', [c.brandId])
    expect((await homeOf(c.admin)).customer).toEqual({ limit: null, notConnected: [] })
  })

  it('adds the AI cap and the paid platforms’ ad caps, and lists platforms with no account given', async () => {
    await q(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at)
       values ($1, 'paid', $2::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', $3, $4, now())`,
      [c.brandId, JSON.stringify(selection), `order_hc_${c.brandId}`, c.adminId],
    )
    expect((await homeOf(c.admin)).customer).toEqual({
      limit: { limitInr: 30000, usedInrMicros: '0' },
      notConnected: ['meta', 'linkedin'],
    })
  })

  it('uses the cap the customer changed since ordering, and drops a platform once its account is given', async () => {
    await q(`insert into app.ad_cap (brand_id, platform, monthly_cap_inr, set_by) values ($1, 'meta', 5000, $2)`, [
      c.brandId,
      c.adminId,
    ])
    await q(`insert into app.account_link (brand_id, platform, mode, added_by) values ($1, 'linkedin', 'gvcc', $2)`, [
      c.brandId,
      c.adminId,
    ])
    expect((await homeOf(c.admin)).customer).toEqual({
      limit: { limitInr: 15000, usedInrMicros: '0' },
      notConnected: ['meta'],
    })
  })

  it('answers a stranger with not found', async () => {
    expect((await c.stranger.request('GET', api(c.brandId, '/home'))).status).toBe(404)
  })
})
