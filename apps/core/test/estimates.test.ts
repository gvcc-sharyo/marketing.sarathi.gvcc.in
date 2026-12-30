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
  // Plenty of credit, so only the monthly limits under test can refuse.
  if (content === 'ai') {
    await q(
      `insert into app.checkout_order_line (brand_id, order_id, service_key, label, amount_inr_micros)
       select brand_id, id, 'content', 'AI content credit', 100000000000 from app.checkout_order where provider_order_id = $1`,
      [`seed_${id}`],
    )
  }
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
  it('a 30 second script costs three clips with Runway, 30 rupees as a slideshow, and nothing if filmed', async () => {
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

  it('a picture post can be designed for 10 rupees or made from the customer’s own photo; ideas cannot be made', async () => {
    const pic = await readyIdea(brandA, PICTURE)
    const read = await admin.request('GET', url(brandA, `/ideas/${pic}`))
    expect(
      read.json.make.map((o: { method: string; priceInr: number | null }) => [o.method, o.priceInr]),
    ).toEqual([
      ['canva', 10],
      ['film', null],
    ])
    expect(JSON.stringify(read.json.make)).not.toContain('Canva')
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

describe('the photo made with AI, where it is switched off', () => {
  it('is neither offered nor accepted', async () => {
    const pic = await readyIdea(brandA, PICTURE)
    const read = await admin.request('GET', url(brandA, `/ideas/${pic}`))
    expect(JSON.stringify(read.json.make)).not.toContain('"photo"')
    const refused = await admin.request('POST', url(brandA, `/ideas/${pic}/make`), {
      body: { method: 'photo' },
    })
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('cannot_make')
  })

  it('ends a request still waiting when it was switched off, so it is not made later', async () => {
    const pic = await readyIdea(brandA, PICTURE)
    const [row] = await q(
      `insert into app.estimate (brand_id, idea_id, method, tool, title, detail, amount_inr_micros, state,
         asked_by, decided_by, decided_at)
       values ($1, $2, 'photo', 'platform', 'A photo', 'd', 10000000, 'approved', $3, $3, now()) returning id`,
      [brandA, pic, adminId],
    )
    const claimed = await fetch(`${stack.server.url}/api/v1/worker/ai-pictures/claim`, {
      method: 'POST',
      headers: {
        authorization: `Worker ${'worker-secret-'.padEnd(48, 'w')}`,
        'content-type': 'application/json',
      },
      body: '{}',
    })
    expect(await claimed.json()).toEqual({ picture: null })
    const [after] = await q('select make_error from app.estimate where id = $1', [row.id])
    expect(after.make_error).toContain('not switched on')
    // Nothing of this stays behind for the tests that follow.
    await q('delete from app.estimate where id = $1', [row.id])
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
    expect(list.json.credit).toEqual({
      limitInr: 10000,
      leftInrMicros: '10000000000',
      balanceInrMicros: '100000000000',
    })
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

describe('the picture maker', () => {
  let brandC: string
  let maker: TestClient
  const charges = async (estimateId: string) =>
    await q('select source, amount_inr_micros::text as m from app.spend_entry where estimate_id = $1', [
      estimateId,
    ])
  const ask = async (result: object = PICTURE) => {
    const id = await readyIdea(brandC, result)
    const made = await maker.request('POST', url(brandC, `/ideas/${id}/make`), { body: { method: 'canva' } })
    expect(made.status).toBe(201)
    return { ideaId: id, estimateId: made.json.estimateId as string }
  }

  beforeAll(async () => {
    brandC = await paidBrand()
    await addUser(stack, {
      email: 'maker@est.test',
      password: PASSWORD,
      role: 'brand_admin',
      brandId: brandC,
    })
    maker = (await enrolledClient(stack, 'maker@est.test', PASSWORD)).client
  })

  it('approving a picture price makes the post at once, charges it once, and the post waits for a yes', async () => {
    const { ideaId, estimateId } = await ask()
    expect((await q('select tool from app.estimate where id = $1', [estimateId]))[0].tool).toBe('platform')
    const done = await maker.request('POST', url(brandC, `/estimates/${estimateId}/approve`))
    expect(done.status, JSON.stringify(done.json)).toBe(200)
    expect(done.json).toMatchObject({ state: 'made', makeError: null, tool: 'platform' })
    const { contentItemId, contentVersionId } = done.json
    expect(contentItemId).toEqual(expect.any(String))
    expect(await charges(estimateId)).toEqual([{ source: 'platform', m: '10000000' }])

    const version = (
      await q(
        `select s.state, v.payload_canonical, v.provenance from app.content_version v
           join app.content_version_state s on s.content_version_id = v.id where v.id = $1`,
        [contentVersionId],
      )
    )[0]
    expect(version.state).toBe('awaiting_approval')
    const payload = JSON.parse(version.payload_canonical)
    expect(payload).toMatchObject({
      kind: 'social_post',
      title: 'Instagram post: Sankranti, made at home',
      caption: PICTURE.caption,
      hashtags: PICTURE.hashtags,
      call_to_action: 'Message us to know more',
    })
    expect(payload.fact_refs).toBeUndefined()
    expect(version.provenance).toMatchObject({
      source: 'copywriter',
      made: { estimateId, ideaId, by: 'picture_maker' },
      visual: { headline: PICTURE.headline, photo: false },
    })
    expect(
      (
        await q(
          'select count(*)::int as n from app.approval_request where content_version_id = $1 and closed_at is null',
          [contentVersionId],
        )
      )[0].n,
    ).toBe(1)
    const picture = await maker.request(
      'GET',
      url(brandC, `/content/${contentItemId}/versions/${contentVersionId}/picture`),
    )
    expect(picture.status).toBe(200)
    expect(picture.headers.get('content-type')).toContain('image/svg+xml')
    expect(picture.text).toContain('<svg')
    const today = await maker.request('GET', url(brandC, '/content/today'))
    expect(today.json.cards.map((c: { itemId: string }) => c.itemId)).toContain(contentItemId)
    // Its picture was made for it, so its card does not say "No photo yet" although no library photo was used.
    expect(today.json.cards.find((c: { itemId: string }) => c.itemId === contentItemId).warning).toBeNull()
    expect((await maker.request('GET', url(brandC, `/ideas/${ideaId}`))).json.estimate).toMatchObject({
      state: 'made',
      contentItemId,
    })
    expect(
      await q(`select 1 from audit.log where action = 'estimate.made' and subject = $1`, [estimateId]),
    ).toHaveLength(1)

    // Making it again changes nothing and charges nothing more; deciding it again is refused.
    const again = await maker.request('POST', url(brandC, `/estimates/${estimateId}/make`))
    expect(again.status).toBe(200)
    expect(again.json).toMatchObject({ state: 'made', contentItemId, contentVersionId })
    expect((await maker.request('POST', url(brandC, `/estimates/${estimateId}/approve`))).status).toBe(409)
    expect(await charges(estimateId)).toHaveLength(1)
  })

  it('the idea says where the made post stands, and asking again after it is made is a new price, charged once each', async () => {
    const { ideaId, estimateId } = await ask()
    const done = await maker.request('POST', url(brandC, `/estimates/${estimateId}/approve`))
    expect(done.json).toMatchObject({ state: 'made' })
    const read = async () => (await maker.request('GET', url(brandC, `/ideas/${ideaId}`))).json.estimate
    expect(await read()).toMatchObject({ id: estimateId, state: 'made', postState: 'awaiting_approval' })
    const hash = (
      await q('select hash from app.content_version where id = $1', [done.json.contentVersionId])
    )[0].hash
    const approved = await maker.request(
      'POST',
      url(brandC, `/content/${done.json.contentItemId}/versions/${done.json.contentVersionId}/approve`),
      { body: { hash, hash_scheme: 'cv1' } },
    )
    expect(approved.status, JSON.stringify(approved.json)).toBe(201)
    expect(await read()).toMatchObject({ state: 'made', postState: 'approved' })

    // Made already: a second ask puts a NEW price in Approvals (the first stays charged once, never again).
    const second = await maker.request('POST', url(brandC, `/ideas/${ideaId}/make`), {
      body: { method: 'canva' },
    })
    expect(second.status).toBe(201)
    expect(second.json.estimateId).not.toBe(estimateId)
    expect(await read()).toMatchObject({ id: second.json.estimateId, state: 'waiting', postState: null })
    expect(await charges(estimateId)).toHaveLength(1)
    expect(await charges(second.json.estimateId)).toEqual([])
  })

  it('when making fails the yes stays with the reason, nothing is charged, and Try again makes it', async () => {
    const { estimateId } = await ask()
    await q(`insert into app.kill_switch (brand_id, scope, active, set_by) values ($1, 'brand', true, $2)`, [
      brandC,
      adminId,
    ])
    const items = async () =>
      (await q('select count(*)::int as n from app.content_item where brand_id = $1', [brandC]))[0].n
    const before = await items()
    const done = await maker.request('POST', url(brandC, `/estimates/${estimateId}/approve`))
    expect(done.status).toBe(200)
    expect(done.json).toMatchObject({ state: 'approved', contentItemId: null })
    expect(done.json.makeError).toContain('stopped')
    expect(await charges(estimateId)).toEqual([])
    expect(await items()).toBe(before)
    expect(
      await q(`select 1 from audit.log where action = 'estimate.make_failed' and subject = $1`, [estimateId]),
    ).toHaveLength(1)

    await q(
      `update app.kill_switch set active = false, released_by = $2, released_at = now() where brand_id = $1`,
      [brandC, adminId],
    )
    const retried = await maker.request('POST', url(brandC, `/estimates/${estimateId}/make`))
    expect(retried.status, JSON.stringify(retried.json)).toBe(200)
    expect(retried.json).toMatchObject({ state: 'made', makeError: null })
    expect(await charges(estimateId)).toHaveLength(1)
  })

  it('a slideshow of a script stays approved, waiting to be made; a price still waiting cannot be made', async () => {
    const { estimateId } = await ask(SCRIPT)
    const waiting = await maker.request('POST', url(brandC, `/estimates/${estimateId}/make`))
    expect(waiting.status).toBe(409)
    expect(waiting.json.error.code).toBe('not_approved')
    const done = await maker.request('POST', url(brandC, `/estimates/${estimateId}/approve`))
    expect(done.json).toMatchObject({ state: 'approved', makeError: null, contentItemId: null })
    const make = await maker.request('POST', url(brandC, `/estimates/${estimateId}/make`))
    expect(make.status).toBe(409)
    expect(make.json.error.code).toBe('not_made_here')
    expect(await charges(estimateId)).toEqual([])
  })

  it('only someone who may approve budgets makes it, and only in their own business', async () => {
    const { estimateId } = await ask()
    expect((await approver.request('POST', url(brandA, `/estimates/${estimateId}/make`))).status).toBe(403)
    expect((await admin.request('POST', url(brandA, `/estimates/${estimateId}/make`))).status).toBe(404)
    expect((await otherAdmin.request('POST', url(brandB, `/estimates/${estimateId}/make`))).status).toBe(404)
    expect(await charges(estimateId)).toEqual([])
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
