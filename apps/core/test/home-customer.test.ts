import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { api, cast, seedAwaiting, type Cast } from './reads-support.ts'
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
    expect((await homeOf(c.admin)).customer).toEqual({
      decisions: [],
      newIdeas: 0,
      questionnaireToFinish: false,
      limit: null,
      notConnected: [],
      waitingByChannel: [],
      platforms: [],
      report: null,
    })
  })

  it('adds the AI cap and the paid platforms’ ad caps, and lists platforms with no account given', async () => {
    await q(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at)
       values ($1, 'paid', $2::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', $3, $4, now())`,
      [c.brandId, JSON.stringify(selection), `order_hc_${c.brandId}`, c.adminId],
    )
    expect((await homeOf(c.admin)).customer).toEqual({
      decisions: [],
      newIdeas: 0,
      questionnaireToFinish: true,
      limit: { limitInr: 30000, usedInrMicros: '0' },
      notConnected: ['meta', 'linkedin'],
      waitingByChannel: [],
      platforms: [
        {
          key: 'meta',
          ads: { capInr: 20000, usedInrMicros: '0' },
          posts: { writing: 0, waiting: 0, approved: 0 },
        },
        { key: 'linkedin', ads: null, posts: { writing: 0, waiting: 0, approved: 0 } },
      ],
      report: null,
    })
  })

  it('uses the cap the customer changed since ordering, and drops a platform once its account is given', async () => {
    await q(
      `insert into app.ad_cap (brand_id, platform, monthly_cap_inr, set_by) values ($1, 'meta', 5000, $2)`,
      [c.brandId, c.adminId],
    )
    await q(
      `insert into app.account_link (brand_id, platform, mode, added_by) values ($1, 'linkedin', 'gvcc', $2)`,
      [c.brandId, c.adminId],
    )
    const customer = (await homeOf(c.admin)).customer
    expect(customer.limit).toEqual({ limitInr: 15000, usedInrMicros: '0' })
    expect(customer.notConnected).toEqual(['meta'])
    expect(customer.platforms[0].ads).toEqual({ capInr: 5000, usedInrMicros: '0' })
  })

  it('counts posts by channel and platform from the latest plan, and reads the latest website report', async () => {
    const version = await seedAwaiting(stack, c.brandId, new Date())
    const item = (
      await q('select content_item_id as id from app.content_version where id = $1', [version])
    )[0]
    const plan = (
      await q(
        `insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, '2026-12-14', 'system') returning id`,
        [c.brandId],
      )
    )[0]
    for (const [channel, state, itemId] of [
      ['Instagram', 'awaiting_approval', item.id],
      ['Facebook', 'in_production', null],
      ['LinkedIn', 'approved', null],
    ] as const)
      await q(
        `insert into app.content_plan_slot (brand_id, plan_id, channel, day, theme, topic, state, content_item_id)
         values ($1, $2, $3, '2026-12-15', 't', $4, $5, $6)`,
        [c.brandId, plan.id, channel, `topic ${channel}`, state, itemId],
      )
    await q(
      `insert into app.site_report (brand_id, state, site_url, business_name, findings, finished_at)
       values ($1, 'ready', 'https://x.example', 'X', '[{}, {}, {}]'::jsonb, now())`,
      [c.brandId],
    )
    const customer = (await homeOf(c.admin)).customer
    expect(customer.waitingByChannel).toEqual([{ channel: 'Instagram', posts: 1 }])
    expect(customer.platforms.map((p: { key: string; posts: object }) => [p.key, p.posts])).toEqual([
      ['meta', { writing: 1, waiting: 1, approved: 0 }],
      ['linkedin', { writing: 0, waiting: 0, approved: 1 }],
    ])
    expect(customer.report).toMatchObject({ state: 'ready', findings: 3 })
  })

  it('asks the admin, and only the admin, to finish the questionnaire until it is finished', async () => {
    expect((await homeOf(c.admin)).customer.questionnaireToFinish).toBe(true)
    expect((await homeOf(c.viewer)).customer.questionnaireToFinish).toBe(false)
    await q(
      `insert into app.questionnaire (brand_id, run_id, finished_at, finished_by) values ($1, null, now(), $2)`,
      [c.brandId, c.adminId],
    )
    expect((await homeOf(c.admin)).customer.questionnaireToFinish).toBe(false)
  })

  it('answers a stranger with not found', async () => {
    expect((await c.stranger.request('GET', api(c.brandId, '/home'))).status).toBe(404)
  })
})
