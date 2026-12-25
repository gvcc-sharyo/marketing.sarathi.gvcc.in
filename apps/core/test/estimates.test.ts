import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createCapSuggestion } from '../src/estimates/service.ts'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

const PASSWORD = 'correct horse battery'

let stack: Stack
let admin: TestClient
let approver: TestClient
let viewer: TestClient
let otherAdmin: TestClient
let adminId: string
let brandA: string
let brandB: string
let ownBrand: string
let n = 0
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const url = (b: string, tail = '') => `/api/v1/brands/${b}${tail}`

const scene = (from: number, to: number) => ({
  from,
  to,
  see: 'Hands break a laddoo in half.',
  say: { mode: 'text', text: 'Made the way Aaji made it.' },
})
const SCRIPT = {
  kind: 'video_script',
  found: ['Three of four Pune sweet shops post Sankranti offers.'],
  angle: 'Homemade taste.',
  title: 'Gift box reel',
  scenes: [scene(0, 10), scene(10, 20), scene(20, 30)],
  caption: 'Sankranti tastes better with our own jaggery.',
  hashtags: ['#MakarSankranti'],
  sources: [],
  searches: 1,
}
const PICTURE = {
  kind: 'picture_post',
  found: ['Gift boxes sell well before Sankranti.'],
  angle: 'Homemade taste.',
  title: 'Gift box picture',
  picture: 'A gift box open on a table with laddoos.',
  headline: 'Sankranti, made at home',
  caption: 'Order your gift box today.',
  hashtags: ['#MakarSankranti'],
  sources: [],
  searches: 1,
}

async function paidBrand(content: 'ai' | 'own' = 'ai'): Promise<string> {
  const id = await addBrand(stack, `est-${(n += 1)}`)
  await q(`update app.brand set status = 'active', self_serve = true where id = $1`, [id])
  const selection = {
    services: ['seo'],
    platforms: [
      { key: 'meta', organic: true, paid: true, adCapInr: 20000 },
      { key: 'linkedin', organic: true, paid: true, adCapInr: 5000 },
    ],
    content,
    ...(content === 'ai' ? { aiCapInr: 10000, aiTools: ['canva'] } : {}),
  }
  await q(
    `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
       total_inr_micros, provider, provider_order_id, created_by, paid_at)
     values ($1, 'paid', $2::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', $3, $4, now())`,
    [id, JSON.stringify(selection), `seed_${id}`, adminId],
  )
  return id
}

async function readyIdea(brandId: string, result: object = SCRIPT, source = 'customer'): Promise<string> {
  const kind = (result as { kind: string }).kind
  return (
    await q(
      `insert into app.idea (brand_id, kind, request, source, state, result, finished_at)
       values ($1, $2, 'A Sankranti offer', $3, 'ready', $4::jsonb, now()) returning id`,
      [brandId, kind, source, JSON.stringify(result)],
    )
  )[0].id as string
}

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true })
  adminId = await addUser(stack, { email: 'owner@est.test', password: PASSWORD, platformOwner: true })
  brandA = await paidBrand()
  brandB = await paidBrand()
  ownBrand = await paidBrand('own')
  for (const [email, role, brandId] of [
    ['admin@est.test', 'brand_admin', brandA],
    ['approver@est.test', 'approver', brandA],
    ['viewer@est.test', 'viewer', brandA],
    ['other@est.test', 'brand_admin', brandB],
  ] as const) {
    await addUser(stack, { email, password: PASSWORD, role, brandId })
  }
  admin = (await enrolledClient(stack, 'admin@est.test', PASSWORD)).client
  approver = (await enrolledClient(stack, 'approver@est.test', PASSWORD)).client
  viewer = (await enrolledClient(stack, 'viewer@est.test', PASSWORD)).client
  otherAdmin = (await enrolledClient(stack, 'other@est.test', PASSWORD)).client
}, 120_000)
afterAll(async () => stack?.close())

describe('the ways a script can be made, with their prices', () => {
  it('a 30 second script costs three clips with Runway, 30 rupees with Canva, and nothing if filmed', async () => {
    const id = await readyIdea(brandA)
    const read = await viewer.request('GET', url(brandA, `/ideas/${id}`))
    expect(read.status).toBe(200)
    expect(
      read.json.make.map((o: { method: string; priceInr: number | null }) => [o.method, o.priceInr]),
    ).toEqual([
      ['ai_video', 450],
      ['canva', 30],
      ['film', null],
    ])
    expect(read.json.estimate).toBeNull()
  })

  it('a picture post can be made with Canva or from the customer’s own photo; ideas cannot be made', async () => {
    const pic = await readyIdea(brandA, PICTURE)
    const read = await admin.request('GET', url(brandA, `/ideas/${pic}`))
    expect(read.json.make.map((o: { method: string }) => o.method)).toEqual(['canva', 'film'])
    const ideas = await readyIdea(brandA, {
      kind: 'ideas',
      found: ['f'],
      angle: 'a',
      ideas: Array.from({ length: 5 }, (_, i) => ({ title: `Idea ${i}`, why: 'Because.' })),
      sources: [],
      searches: 1,
    })
    expect((await admin.request('GET', url(brandA, `/ideas/${ideas}`))).json.make).toEqual([])
    const refused = await admin.request('POST', url(brandA, `/ideas/${ideas}/make`), {
      body: { method: 'canva' },
    })
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('cannot_make')
  })
})

describe('making a price, and deciding it', () => {
  let ideaId: string
  let estimateId: string

  it('an approver asks; a viewer cannot; the price waits with the idea’s title', async () => {
    ideaId = await readyIdea(brandA)
    const body = { method: 'ai_video' }
    expect((await viewer.request('POST', url(brandA, `/ideas/${ideaId}/make`), { body })).status).toBe(403)
    const made = await approver.request('POST', url(brandA, `/ideas/${ideaId}/make`), { body })
    expect(made.status).toBe(201)
    estimateId = made.json.estimateId
    const row = (
      await q('select state, tool, title, amount_inr_micros::text as m from app.estimate where id = $1', [
        estimateId,
      ])
    )[0]
    expect(row).toMatchObject({ state: 'waiting', tool: 'runway', m: '450000000' })
    expect(row.title).toContain('Gift box reel')
    expect((await approver.request('GET', url(brandA, `/ideas/${ideaId}`))).json.estimate).toMatchObject({
      state: 'waiting',
    })
  })

  it('a second price for the same script is refused while one waits', async () => {
    const again = await approver.request('POST', url(brandA, `/ideas/${ideaId}/make`), {
      body: { method: 'canva' },
    })
    expect(again.status).toBe(409)
  })

  it('only someone who may approve budgets sees and decides prices', async () => {
    for (const who of [approver, viewer]) {
      expect((await who.request('GET', url(brandA, '/estimates'))).status).toBe(403)
      expect((await who.request('POST', url(brandA, `/estimates/${estimateId}/approve`))).status).toBe(403)
    }
    const list = await admin.request('GET', url(brandA, '/estimates'))
    expect(list.status).toBe(200)
    expect(list.json.credit).toEqual({ limitInr: 10000, leftInrMicros: '10000000000' })
    expect(list.json.items[0]).toMatchObject({ id: estimateId, state: 'waiting' })
  })

  it('another business cannot see or decide it', async () => {
    expect((await otherAdmin.request('POST', url(brandB, `/estimates/${estimateId}/approve`))).status).toBe(
      404,
    )
    expect((await otherAdmin.request('GET', url(brandB, '/estimates'))).json.items).toEqual([])
  })

  it('Home lists the price as a decision for the admin only', async () => {
    const adminHome = await admin.request('GET', url(brandA, '/home'))
    expect(adminHome.json.customer.decisions).toEqual([
      expect.objectContaining({ kind: 'estimate', id: estimateId, amountInrMicros: '450000000' }),
    ])
    expect((await approver.request('GET', url(brandA, '/home'))).json.customer.decisions).toEqual([])
  })

  it('approving keeps it as approved and charges nothing; deciding twice is refused', async () => {
    const done = await admin.request('POST', url(brandA, `/estimates/${estimateId}/approve`))
    expect(done.status).toBe(200)
    expect(done.json.state).toBe('approved')
    expect(
      (await q('select count(*)::int as n from app.spend_entry where brand_id = $1', [brandA]))[0].n,
    ).toBe(0)
    const audit = await q(
      `select actor_kind from audit.log where action = 'estimate.approved' and subject = $1`,
      [estimateId],
    )
    expect(audit).toHaveLength(1)
    expect((await admin.request('POST', url(brandA, `/estimates/${estimateId}/decline`))).status).toBe(409)
    expect((await admin.request('GET', url(brandA, `/ideas/${ideaId}`))).json.estimate).toMatchObject({
      state: 'approved',
    })
  })

  it('declining says not now and changes nothing else', async () => {
    const id = await readyIdea(brandA, PICTURE)
    const made = await admin.request('POST', url(brandA, `/ideas/${id}/make`), { body: { method: 'canva' } })
    const done = await admin.request('POST', url(brandA, `/estimates/${made.json.estimateId}/decline`))
    expect(done.json.state).toBe('declined')
    expect((await admin.request('GET', url(brandA, `/ideas/${id}`))).json.estimate.state).toBe('declined')
  })

  it('a price above what is left of the AI limit is refused and stays waiting', async () => {
    const id = await readyIdea(brandA)
    const made = await admin.request('POST', url(brandA, `/ideas/${id}/make`), {
      body: { method: 'ai_video' },
    })
    await q(
      `insert into app.spend_entry (brand_id, kind, source, amount_inr_micros, at)
       values ($1, 'ai', 'runway', 9800000000, now())`,
      [brandA],
    )
    const refused = await admin.request('POST', url(brandA, `/estimates/${made.json.estimateId}/approve`))
    expect(refused.status).toBe(409)
    expect(JSON.stringify(refused.json)).toContain('above what is left of your AI limit')
    expect((await q('select state from app.estimate where id = $1', [made.json.estimateId]))[0].state).toBe(
      'waiting',
    )
  })

  it('a business that chose its own pictures and videos cannot be given a price', async () => {
    const id = await readyIdea(ownBrand)
    await addUser(stack, {
      email: 'own@est.test',
      password: PASSWORD,
      role: 'brand_admin',
      brandId: ownBrand,
    })
    const own = (await enrolledClient(stack, 'own@est.test', PASSWORD)).client
    const refused = await own.request('POST', url(ownBrand, `/ideas/${id}/make`), {
      body: { method: 'canva' },
    })
    expect(refused.status).toBe(409)
    expect(JSON.stringify(refused.json)).toContain('own pictures and videos')
  })
})

describe('ideas the agents wrote on their own', () => {
  it('count as new on Home until they are read', async () => {
    const id = await readyIdea(brandA, SCRIPT, 'weekly')
    const before = (await admin.request('GET', url(brandA, '/home'))).json.customer.newIdeas
    expect(before).toBeGreaterThanOrEqual(1)
    await admin.request('GET', url(brandA, `/ideas/${id}`))
    expect((await admin.request('GET', url(brandA, '/home'))).json.customer.newIdeas).toBe(before - 1)
  })
})

describe('suggestions to move ad cap', () => {
  const deps = () => ({ audit: stack.jobs!.audit, now: () => new Date() })
  it('approving moves the cap between the two platforms; declining changes nothing', async () => {
    const made = await createCapSuggestion(stack.appPool, deps(), brandA, {
      fromPlatform: 'meta',
      toPlatform: 'linkedin',
      amountInr: 1000,
      reason: 'LinkedIn brought more visits for each rupee this month.',
    })
    const list = await admin.request('GET', url(brandA, '/cap-suggestions'))
    expect(list.json.items[0]).toMatchObject({ id: made.suggestionId, state: 'waiting', amountInr: 1000 })
    expect((await approver.request('GET', url(brandA, '/cap-suggestions'))).status).toBe(403)
    const home = await admin.request('GET', url(brandA, '/home'))
    const move = home.json.customer.decisions.find((d: { kind: string }) => d.kind === 'cap')
    expect(move.title).toBe('Move ₹1,000 of ad cap from Meta to LinkedIn')
    const done = await admin.request('POST', url(brandA, `/cap-suggestions/${made.suggestionId}/approve`))
    expect(done.json.state).toBe('approved')
    const caps = await q(
      `select platform, monthly_cap_inr from app.ad_cap where brand_id = $1 order by platform`,
      [brandA],
    )
    expect(caps).toEqual([
      { platform: 'linkedin', monthly_cap_inr: 6000 },
      { platform: 'meta', monthly_cap_inr: 19000 },
    ])
    const second = await createCapSuggestion(stack.appPool, deps(), brandA, {
      fromPlatform: 'meta',
      toPlatform: 'linkedin',
      amountInr: 500,
      reason: 'Again.',
    })
    await admin.request('POST', url(brandA, `/cap-suggestions/${second.suggestionId}/decline`))
    expect(
      (
        await q(`select monthly_cap_inr from app.ad_cap where brand_id = $1 and platform = 'meta'`, [brandA])
      )[0].monthly_cap_inr,
    ).toBe(19000)
  })

  it('is refused when the platform has already spent more than its cap would be, and for a platform not bought', async () => {
    const big = await createCapSuggestion(stack.appPool, deps(), brandB, {
      fromPlatform: 'linkedin',
      toPlatform: 'meta',
      amountInr: 4000,
      reason: 'Move it.',
    })
    await q(
      `insert into app.spend_entry (brand_id, kind, source, amount_inr_micros, at)
       values ($1, 'ads', 'linkedin', 2000000000, now())`,
      [brandB],
    )
    const refused = await otherAdmin.request(
      'POST',
      url(brandB, `/cap-suggestions/${big.suggestionId}/approve`),
    )
    expect(refused.status).toBe(409)
    await expect(
      createCapSuggestion(stack.appPool, deps(), brandB, {
        fromPlatform: 'google',
        toPlatform: 'meta',
        amountInr: 100,
        reason: 'x',
      }),
    ).rejects.toMatchObject({ code: 'not_bought' })
  })
})

describe('one platform’s ads', () => {
  it('shows the cap, what was spent and on which days, to a person who may approve budgets', async () => {
    await q(
      `insert into app.spend_entry (brand_id, kind, source, amount_inr_micros, at)
       values ($1, 'ads', 'meta', 1500000000, now())`,
      [brandA],
    )
    const read = await admin.request('GET', url(brandA, '/campaigns/meta'))
    expect(read.status).toBe(200)
    expect(read.json.capInr).toBe(19000)
    expect(BigInt(read.json.spentInrMicros)).toBeGreaterThanOrEqual(1500000000n)
    const today = read.json.perDay.at(-1)
    expect(today.day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(BigInt(today.inrMicros)).toBeGreaterThanOrEqual(1500000000n)
    expect((await approver.request('GET', url(brandA, '/campaigns/meta'))).status).toBe(403)
    expect((await admin.request('GET', url(brandA, '/campaigns/google'))).status).toBe(404)
    expect((await otherAdmin.request('GET', url(brandA, '/campaigns/meta'))).status).toBe(404)
  })
})
