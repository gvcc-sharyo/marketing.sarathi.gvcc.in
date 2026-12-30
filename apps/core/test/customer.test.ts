import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NOW, PASSWORD, api, cast, readsStack, seedAwaiting, seedRun, type Cast } from './reads-support.ts'
import type { Stack } from './support.ts'

let stack: Stack
let c: Cast
let d: Cast

beforeAll(async () => {
  stack = await readsStack()
  c = await cast(stack, 'cv')
  d = await cast(stack, 'cw')
})
afterAll(async () => stack?.close())

describe('services of a business', () => {
  it('is an empty list for a business that has bought nothing, for a member', async () => {
    for (const who of [c.admin, c.approver, c.viewer]) {
      const res = await who.request('GET', api(c.brandId, '/services'))
      expect(res.status).toBe(200)
      expect(res.json).toEqual({ items: [], questionnaireFinished: false, aiCreditInrMicros: null })
    }
  })

  it('refuses a stranger with 404', async () => {
    expect((await c.stranger.request('GET', api(c.brandId, '/services'))).status).toBe(404)
  })

  it('lets only the platform owner set services, then every member reads them in catalogue order', async () => {
    const body = {
      services: [
        {
          key: 'geo',
          state: 'working',
          periodStart: '2026-10-01',
          periodEnd: '2026-10-31',
          monthlyFeeInrMicros: '5000000000',
        },
        { key: 'seo', state: 'setting_up' },
      ],
    }
    expect((await c.admin.request('PUT', api(c.brandId, '/services'), { body })).status).toBe(403)
    expect((await c.owner.request('PUT', api(c.brandId, '/services'), { body })).status).toBe(200)
    const asViewer = await c.viewer.request('GET', api(c.brandId, '/services'))
    expect(asViewer.json.items.map((i: { key: string }) => i.key)).toEqual(['seo', 'geo'])
    // Money is for those who may see spending (edit_profile): a viewer sees the service, not its fee.
    expect(asViewer.json.items[1].monthlyFeeInrMicros).toBeNull()
    const res = await c.admin.request('GET', api(c.brandId, '/services'))
    expect(res.json.items[1]).toEqual({
      key: 'geo',
      name: 'GEO',
      plain: expect.any(String),
      state: 'working',
      paused: false,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      monthlyFeeInrMicros: '5000000000',
    })
    expect(res.json.items[0].monthlyFeeInrMicros).toBeNull()
    const audited = await stack.db.admin.query(
      `select 1 from audit.log where chain_key = $1 and action = 'brand.services_set'`,
      [c.brandId],
    )
    expect(audited.rowCount).toBe(1)
  })

  it('setting a service again updates it and an unknown key is refused', async () => {
    const again = await c.owner.request('PUT', api(c.brandId, '/services'), {
      body: { services: [{ key: 'seo', state: 'working' }] },
    })
    expect(again.status).toBe(200)
    const items = (await c.admin.request('GET', api(c.brandId, '/services'))).json.items
    expect(items.find((i: { key: string }) => i.key === 'seo').state).toBe('working')
    const bad = await c.owner.request('PUT', api(c.brandId, '/services'), {
      body: { services: [{ key: 'tiktok' }] },
    })
    expect(bad.status).toBe(422)
    expect(bad.json.error.code).toBe('unknown_service')
  })

  it('shows every service as paused while the business is stopped', async () => {
    await stack.db.admin.query(
      `insert into app.kill_switch (brand_id, scope, active, set_by) values ($1, 'brand', true, $2)`,
      [c.brandId, c.adminId],
    )
    const items = (await c.admin.request('GET', api(c.brandId, '/services'))).json.items
    expect(items.every((i: { paused: boolean }) => i.paused)).toBe(true)
    await stack.db.admin.query(`update app.kill_switch set active = false where brand_id = $1`, [c.brandId])
    const after = (await c.admin.request('GET', api(c.brandId, '/services'))).json.items
    expect(after.some((i: { paused: boolean }) => i.paused)).toBe(false)
  })
})

describe('the businesses of one account', () => {
  it('lists exactly the businesses the person belongs to, with what waits and what agent work cost', async () => {
    // c's admin also belongs to d's business as an approver.
    await stack.db.admin.query(
      `insert into app.membership (brand_id, user_id, role) values ($1, $2, 'approver')`,
      [d.brandId, c.adminId],
    )
    await seedAwaiting(stack, c.brandId, new Date(NOW.getTime() - 3_600_000))
    await seedAwaiting(stack, c.brandId, new Date(NOW.getTime() - 7_200_000))
    await seedRun(stack, d.brandId, { agent: 'summary', usd: 1_000_000n, inr: 83_000_000n })
    const res = await c.admin.request('GET', '/api/v1/account/businesses')
    expect(res.status).toBe(200)
    const items = res.json.items as Array<Record<string, unknown>>
    expect(items.map((i) => i.id).sort()).toEqual([c.brandId, d.brandId].sort())
    const mine = items.find((i) => i.id === c.brandId)!
    expect(mine).toMatchObject({ role: 'brand_admin', waitingForYou: 2, stopped: false, selfServe: false })
    expect(mine.services).toEqual(['seo', 'geo'])
    const theirs = items.find((i) => i.id === d.brandId)!
    expect(theirs).toMatchObject({ role: 'approver', waitingForYou: 0 })
    // An approver may approve posts but does not see money; the admin side of the same account does.
    expect(theirs.costThisMonth).toBeNull()
    expect(mine.costThisMonth).toEqual({ usdMicros: '0', inrMicros: '0' })
  })

  it('dates each paid month: the next day a service runs out, else the day the last one did', async () => {
    const day = (offset: number): string =>
      new Date(NOW.getTime() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10)
    const set = (seo: number, geo: number) =>
      stack.db.admin.query(
        `update app.brand_service set period_start = $2::date - 30,
                period_end = case service_key when 'seo' then $2::date else $3::date end
          where brand_id = $1`,
        [c.brandId, day(seo), day(geo)],
      )
    const paidUntil = async (brandId: string): Promise<unknown> => {
      const res = await c.admin.request('GET', '/api/v1/account/businesses')
      return (res.json.items as Array<{ id: string; paidUntil: string | null }>).find(
        (i) => i.id === brandId,
      )!.paidUntil
    }
    await set(5, 20)
    expect(await paidUntil(c.brandId)).toBe(day(5))
    await set(-10, -3)
    expect(await paidUntil(c.brandId)).toBe(day(-3))
    expect(await paidUntil(d.brandId)).toBeNull()
  })

  it('never lists a business the person does not belong to', async () => {
    const res = await d.stranger.request('GET', '/api/v1/account/businesses')
    const ids = (res.json.items as Array<{ id: string }>).map((i) => i.id)
    expect(ids).not.toContain(c.brandId)
  })

  it('lists self-serve customer businesses for the platform owner', async () => {
    const made = await c.owner.request('POST', '/api/v1/brands', {
      body: { name: 'Self Serve Co', slug: 'self-serve-co' },
    })
    expect(made.status).toBe(201)
    const res = await c.owner.request('GET', '/api/v1/account/businesses')
    const ids = (res.json.items as Array<{ id: string }>).map((i) => i.id)
    expect(ids).toContain(made.json.id)
  })

  it('needs a session', async () => {
    expect((await stack.newClient().request('GET', '/api/v1/account/businesses')).status).toBe(401)
    void PASSWORD
  })
})

describe('spending of a business', () => {
  it('adds up agent work this month per agent, and leaves other months and other businesses out', async () => {
    await seedRun(stack, c.brandId, { agent: 'research', usd: 2_000_000n, inr: 166_000_000n })
    await seedRun(stack, c.brandId, { agent: 'summary', usd: 1_000_000n, inr: 83_000_000n })
    await seedRun(stack, c.brandId, {
      agent: 'summary',
      usd: 4_000_000n,
      inr: 332_000_000n,
      startedAt: new Date('2026-09-15T10:00:00Z'),
    })
    const res = await c.admin.request('GET', api(c.brandId, '/spending'))
    expect(res.status).toBe(200)
    expect(res.json.month).toBe('2026-10')
    expect(res.json.agentWork.total).toEqual({ usdMicros: '3000000', inrMicros: '249000000' })
    expect(res.json.agentWork.byAgent).toEqual([
      { agent: 'research', cost: { usdMicros: '2000000', inrMicros: '166000000' } },
      { agent: 'summary', cost: { usdMicros: '1000000', inrMicros: '83000000' } },
    ])
    expect(res.json.fee.monthlyInrMicros).toBe('5000000000')
    // Nothing is bought on this business, so there is no limit to show; the alert choices are the recommended ones.
    expect(res.json.limits).toBeNull()
    expect(res.json.settings).toMatchObject({ alertAt80: true, alertAt100: true, onLimit: 'pause_and_ask' })
    expect(res.json.resetsOn).toBe('2026-11-01')
    const sept = await c.admin.request('GET', api(c.brandId, '/spending?month=2026-09'))
    expect(sept.json.agentWork.total).toEqual({ usdMicros: '4000000', inrMicros: '332000000' })
    const other = await d.admin.request('GET', api(d.brandId, '/spending'))
    expect(other.json.agentWork.total).toEqual({ usdMicros: '1000000', inrMicros: '83000000' })
  })

  it('answers zero for a month with no work, and refuses a bad month', async () => {
    const quiet = await c.admin.request('GET', api(c.brandId, '/spending?month=2026-01'))
    expect(quiet.json.agentWork).toEqual({ total: { usdMicros: '0', inrMicros: '0' }, byAgent: [] })
    expect((await c.admin.request('GET', api(c.brandId, '/spending?month=2026-13'))).status).toBe(400)
    expect((await c.admin.request('GET', api(c.brandId, '/spending?month=soon'))).status).toBe(400)
  })

  it('is for the brand admin and the owner only', async () => {
    expect((await c.owner.request('GET', api(c.brandId, '/spending'))).status).toBe(200)
    expect((await c.viewer.request('GET', api(c.brandId, '/spending'))).status).toBe(403)
    expect((await c.approver.request('GET', api(c.brandId, '/spending'))).status).toBe(403)
    expect((await c.stranger.request('GET', api(c.brandId, '/spending'))).status).toBe(404)
  })
})

// Last in the file: it buys for the first business and spends, which the figures above do not expect.
describe('the limit used, on a business card', () => {
  it('says what is used of the monthly limit, to a person who may see money', async () => {
    await stack.db.admin.query(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at)
       values ($1, 'paid', $2::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', 'order_limit_used', $3, now())`,
      [
        c.brandId,
        JSON.stringify({ services: ['seo'], platforms: [], content: 'ai', aiCapInr: 6000, aiTools: [] }),
        c.adminId,
      ],
    )
    await stack.db.admin.query(
      `insert into app.spend_entry (brand_id, kind, source, amount_inr_micros, at)
       values ($1, 'ai', 'canva', 150000000, $2)`,
      [c.brandId, NOW],
    )
    const items = (await c.admin.request('GET', '/api/v1/account/businesses')).json.items as Array<{
      id: string
      limitUsed: unknown
    }>
    expect(items.find((i) => i.id === c.brandId)!.limitUsed).toEqual({
      usedInrMicros: '150000000',
      limitInr: 6000,
    })
    // Nothing bought, or a person who does not see money: nothing to say.
    expect(items.find((i) => i.id === d.brandId)!.limitUsed).toBeNull()
  })
})
