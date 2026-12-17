import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { api, cast, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

// Connected accounts: a customer records which account is theirs for each platform they bought.

let stack: Stack
let c: Cast
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const url = (brandId: string, rest = '') => api(brandId, `/accounts${rest}`)
const selection = {
  services: ['seo'],
  platforms: [
    { key: 'meta', organic: true, paid: true, adCapInr: 20000 },
    { key: 'linkedin', organic: true, paid: false },
  ],
  content: 'own',
  aiTools: [],
}

describe('connected accounts', () => {
  beforeAll(async () => {
    stack = await createStack({ realAudit: true })
    c = await cast(stack, 'ac')
    await q('update app.brand set self_serve = true where id = $1', [c.brandId])
    await q(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at)
       values ($1, 'paid', $2::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', $3, $4, now())`,
      [c.brandId, JSON.stringify(selection), `order_ac_${c.brandId}`, c.adminId],
    )
  })
  afterAll(async () => stack?.close())

  it('lists the platforms the customer bought, with what each is for and nothing connected yet', async () => {
    const res = await c.admin.request('GET', url(c.brandId))
    expect(res.status).toBe(200)
    expect(res.json.platforms).toEqual([
      { platform: 'meta', organic: true, paid: true, adCapInr: 20000, link: null },
      { platform: 'linkedin', organic: true, paid: false, adCapInr: null, link: null },
    ])
    expect((await c.viewer.request('GET', url(c.brandId))).status).toBe(200)
    expect((await c.stranger.request('GET', url(c.brandId))).status).toBe(404)
  })

  it('saves the details of a bought platform, and changes them in place', async () => {
    const put = (platform: string, body: object, who = c.admin) =>
      who.request('PUT', url(c.brandId, `/${platform}`), { body })
    const made = await put('meta', { handle: '@greenleaf.organics', url: 'https://instagram.com/greenleaf.organics', adAccount: 'Greenleaf ad account 1' })
    expect(made.status).toBe(200)
    const again = await put('meta', { handle: '@greenleaf', url: null, adAccount: null })
    expect(again.status).toBe(200)
    const res = await c.admin.request('GET', url(c.brandId))
    expect(res.json.platforms[0].link).toMatchObject({ handle: '@greenleaf', url: null, adAccount: null })
    expect(await q('select count(*)::int as n from app.account_link where brand_id = $1', [c.brandId])).toEqual([{ n: 1 }])
    const log = await q(`select action from audit.log where chain_key = $1 and action = 'account.linked' order by seq`, [c.brandId])
    expect(log).toHaveLength(2)
  })

  it('refuses a platform that was not bought, bad details, a viewer, an approver and a stranger', async () => {
    const put = (platform: string, body: object, who: Cast['admin']) =>
      who.request('PUT', url(c.brandId, `/${platform}`), { body })
    expect((await put('google', { handle: 'x' }, c.admin)).status).toBe(409)
    expect((await put('tiktok', { handle: 'x' }, c.admin)).status).toBe(400)
    expect((await put('linkedin', { handle: '' }, c.admin)).status).toBe(400)
    expect((await put('linkedin', { handle: 'x', url: 'javascript:alert(1)' }, c.admin)).status).toBe(400)
    expect((await put('linkedin', { handle: 'x', extra: 1 }, c.admin)).status).toBe(400)
    expect((await put('linkedin', { handle: 'x' }, c.viewer)).status).toBe(403)
    expect((await put('linkedin', { handle: 'x' }, c.approver)).status).toBe(403)
    expect((await put('linkedin', { handle: 'x' }, c.stranger)).status).toBe(404)
  })

  it('removes the details on request, and says so in the audit log', async () => {
    expect((await c.viewer.request('DELETE', url(c.brandId, '/meta'))).status).toBe(403)
    const gone = await c.admin.request('DELETE', url(c.brandId, '/meta'))
    expect(gone.status).toBe(200)
    expect((await c.admin.request('GET', url(c.brandId))).json.platforms[0].link).toBeNull()
    const log = await q(`select action from audit.log where chain_key = $1 and action = 'account.removed'`, [c.brandId])
    expect(log).toHaveLength(1)
    expect((await c.admin.request('DELETE', url(c.brandId, '/meta'))).status).toBe(404)
  })

  it('shows a business with no paid order an empty list, not an error', async () => {
    const bare = await cast(stack, 'acb')
    const res = await bare.admin.request('GET', url(bare.brandId))
    expect(res.status).toBe(200)
    expect(res.json.platforms).toEqual([])
  })
})
