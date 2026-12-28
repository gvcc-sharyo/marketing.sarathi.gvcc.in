import { withBrand } from '@mkt/db'
import { CUSTOMER_QUESTIONS } from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  confirmCustomerFacts,
  customerFactStatement,
  CUSTOMER_WHY,
} from '../src/onboarding/customer-facts.ts'
import { FACTS_FROM_QUESTIONNAIRE } from '../src/ideas/service.ts'
import { factHash } from '../src/onboarding/suggestions.ts'
import { api, cast, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

// The customer's own questionnaire: a self-serve business that has paid answers fixed questions in parts, saved as
// typed; "Start my agents" finishes it the way the owner-run one finishes (owner statements and profile items).

let stack: Stack
let c: Cast
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const url = (brandId: string, rest = '') => api(brandId, `/questionnaire${rest}`)

async function selfServe(paid: boolean): Promise<Cast> {
  const cc = await cast(stack, 'cq')
  await q('update app.brand set self_serve = true, name = $2 where id = $1', [
    cc.brandId,
    'Greenleaf Organics',
  ])
  if (paid) {
    await q(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at)
       values ($1, 'paid', '{}'::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', $2, $3, now())`,
      [cc.brandId, `order_cq_${cc.brandId}`, cc.adminId],
    )
  }
  return cc
}
const idOf = (reply: { json: { parts: { questions: { id: string; key: string }[] }[] } }, key: string) =>
  reply.json.parts.flatMap((p) => p.questions).find((x) => x.key === key)!.id

describe('the customer questionnaire', () => {
  beforeAll(async () => {
    stack = await createStack({ realAudit: true })
    c = await selfServe(true)
  })
  afterAll(async () => stack?.close())

  it('is shown to the business admin once paid: every part, the business name suggested, nothing answered', async () => {
    const res = await c.admin.request('GET', url(c.brandId))
    expect(res.status).toBe(200)
    expect(res.json.parts.map((p: { title: string }) => p.title)).toEqual([
      'Business',
      'Website and products',
      'Who to reach',
      'Competitors',
      'Voice and never-say',
    ])
    expect(res.json.parts.flatMap((p: { questions: unknown[] }) => p.questions)).toHaveLength(
      CUSTOMER_QUESTIONS.length,
    )
    const name = res.json.parts[0].questions[0]
    expect(name).toMatchObject({ key: 'business_name', suggestedAnswer: 'Greenleaf Organics', answer: null })
    expect(res.json).toMatchObject({ finished: false, canStart: false, answered: 0 })
    expect(res.json.parts[0]).toMatchObject({ done: false, needed: true })
    // What was paid, for the progress bar; the seeded order has no lines.
    expect(res.json.paid).toEqual({ totalInrMicros: '1180000', labels: [] })
    expect(res.json.parts[3]).toMatchObject({ done: true, needed: false })
    // Asking again gives the same questions, not a second set.
    const again = await c.admin.request('GET', url(c.brandId))
    expect(idOf(again, 'goals')).toBe(idOf(res, 'goals'))
    expect(
      await q('select count(*)::int as n from app.questionnaire where brand_id = $1', [c.brandId]),
    ).toEqual([{ n: 1 }])
  })

  it('is closed to a viewer, a stranger and the unpaid, and to a business the owner runs', async () => {
    expect((await c.viewer.request('GET', url(c.brandId))).status).toBe(403)
    expect((await c.stranger.request('GET', url(c.brandId))).status).toBe(404)
    const unpaid = await selfServe(false)
    const res = await unpaid.admin.request('GET', url(unpaid.brandId))
    expect(res.status).toBe(409)
    expect(res.json.error.code).toBe('payment_needed')
    const owned = await cast(stack, 'cqo')
    const own = await owned.admin.request('GET', url(owned.brandId))
    expect(own.status).toBe(409)
    expect(own.json.error.code).toBe('not_self_serve')
  })

  it('saves answers as typed, deletes an empty one, and says which parts are done', async () => {
    const read = await c.admin.request('GET', url(c.brandId))
    const put = (key: string, value: string) =>
      c.admin.request('PUT', url(c.brandId, `/answers/${idOf(read, key)}`), { body: { value } })
    expect((await put('business_name', 'Greenleaf Organics')).json).toEqual({ answered: true })
    await put('what_they_sell', 'Certified organic produce, delivered weekly.')
    expect((await put('goals', 'Call us')).status).toBe(200)
    expect((await put('goals', '  ')).json).toEqual({ answered: false })
    const after = await c.admin.request('GET', url(c.brandId))
    expect(after.json.answered).toBe(2)
    expect(after.json.parts[0]).toMatchObject({ done: true })
    expect(after.json.parts[1]).toMatchObject({ done: false })
    expect(after.json.canStart).toBe(false)
    expect(
      (
        await c.viewer.request('PUT', url(c.brandId, `/answers/${idOf(read, 'goals')}`), {
          body: { value: 'x' },
        })
      ).status,
    ).toBe(403)
  })

  it('refuses to start the agents until the needed parts are answered, then finishes into statements and profile items', async () => {
    const services = () => c.admin.request('GET', api(c.brandId, '/services'))
    expect((await services()).json.questionnaireFinished).toBe(false)
    const early = await c.admin.request('POST', url(c.brandId, '/finish'), { body: {} })
    expect(early.status).toBe(409)
    expect(early.json.error.code).toBe('needed_parts')
    const read = await c.admin.request('GET', url(c.brandId))
    const put = (key: string, value: string) =>
      c.admin.request('PUT', url(c.brandId, `/answers/${idOf(read, key)}`), { body: { value } })
    await put('main_products', 'Vegetables, fruit and staples.')
    await put('audiences', 'Health-conscious families in Pune.')
    await put('places_served', 'Pune, Mumbai')
    const ready = await c.admin.request('GET', url(c.brandId))
    expect(ready.json.canStart).toBe(true)
    const done = await c.admin.request('POST', url(c.brandId, '/finish'), { body: {} })
    expect(done.status).toBe(200)
    expect(done.json).toMatchObject({ answered: 5 })
    expect((await services()).json.questionnaireFinished).toBe(true)
    const items = await q(
      `select key, value from app.profile_item where brand_id = $1 and superseded_by is null order by key`,
      [c.brandId],
    )
    expect(items.map((r) => r.key)).toEqual([
      'audiences',
      'business_name',
      'main_products',
      'places_served',
      'what_they_sell',
    ])
    expect(await q(`select step from app.onboarding where brand_id = $1`, [c.brandId])).toEqual([
      { step: 'facts_rules' },
    ])
    // The answers about the business are its confirmed facts; whom to reach is not one.
    expect(
      (
        await q(`select statement from app.verified_fact where brand_id = $1 and status = 'active'`, [
          c.brandId,
        ])
      )
        .map((r) => r.statement)
        .sort(),
    ).toEqual(
      [
        'Business name: Greenleaf Organics.',
        'Main products and services: Vegetables, fruit and staples.',
        'Places served: Pune, Mumbai.',
        'What the business sells: Certified organic produce, delivered weekly.',
      ].sort(),
    )
    const log = await q(
      `select action from audit.log where chain_key = $1 and action = 'onboarding.questionnaire_finished'`,
      [c.brandId],
    )
    expect(log).toHaveLength(1)
    const final = await c.admin.request('GET', url(c.brandId))
    expect(final.json).toMatchObject({ finished: true })
    const late = await c.admin.request('PUT', url(c.brandId, `/answers/${idOf(read, 'goals')}`), {
      body: { value: 'Call us' },
    })
    expect(late.status).toBe(409)
    expect((await c.admin.request('POST', url(c.brandId, '/finish'), { body: {} })).status).toBe(409)
  })

  it('cannot reach another business, or an owner-run questionnaire, through a question id', async () => {
    const other = await selfServe(true)
    const theirs = await other.admin.request('GET', url(other.brandId))
    const stolen = await c.admin.request('PUT', url(c.brandId, `/answers/${idOf(theirs, 'goals')}`), {
      body: { value: 'x' },
    })
    expect(stolen.status).toBe(404)
    const owned = await cast(stack, 'cqr')
    const run = await q(`select id from app.run limit 1`)
    void run
    const qn = await q(`insert into app.questionnaire (brand_id, run_id) values ($1, null) returning id`, [
      owned.brandId,
    ])
    const qq = await q(
      `insert into app.question (brand_id, questionnaire_id, key, position, text, why) values ($1, $2, 'goals', 1, 't', 'w') returning id`,
      [owned.brandId, qn[0].id],
    )
    const res = await owned.admin.request('PUT', url(owned.brandId, `/answers/${qq[0].id}`), {
      body: { value: 'x' },
    })
    expect([404, 409]).toContain(res.status)
  })

  describe('the answers as facts', () => {
    const ALL = {
      business_name: 'Greenleaf Organics',
      what_they_sell: 'Certified organic produce, delivered weekly.',
      main_products: 'Vegetables\n\n  Fruit  \nStaples',
      certifications: 'None',
      audiences: 'Health-conscious families in Pune.',
      places_served: 'Pune, Mumbai',
      goals: 'Call us',
      differentiators: 'Same-day harvest to door.',
      competitors: 'FreshCo',
      competitors_not_named: 'BigBasket',
      tone_of_voice: 'Warm and simple',
      never_say: 'Never promise free delivery.',
      pause_dates: '15 August',
    }
    async function answerAndFinish(cc: Cast, answers: Record<string, string>) {
      const read = await cc.admin.request('GET', url(cc.brandId))
      for (const [key, value] of Object.entries(answers)) {
        const put = await cc.admin.request('PUT', url(cc.brandId, `/answers/${idOf(read, key)}`), {
          body: { value },
        })
        expect(put.status).toBe(200)
      }
      expect((await cc.admin.request('POST', url(cc.brandId, '/finish'), { body: {} })).status).toBe(200)
    }
    const factsOf = (brandId: string) =>
      q(
        `select f.statement, f.confirmed_by, f.source_ids::text[] as source_ids,
                f.review_date - current_date as days, s.why, s.decided_by
           from app.verified_fact f join app.suggestion s on s.brand_id = f.brand_id and s.id = f.from_suggestion
          where f.brand_id = $1 and f.status = 'active' order by f.statement`,
        [brandId],
      )

    it('turns only the answers about the business into confirmed facts, each the customer’s, citing their answer', async () => {
      const cc = await selfServe(true)
      await answerAndFinish(cc, ALL)
      const facts = await factsOf(cc.brandId)
      expect(facts.map((f) => f.statement).sort()).toEqual(
        [
          'Business name: Greenleaf Organics.',
          'Main products and services: Vegetables; Fruit; Staples.',
          'Places served: Pune, Mumbai.',
          'What only this business sells: Same-day harvest to door.',
          'What the business sells: Certified organic produce, delivered weekly.',
        ].sort(),
      )
      const statedBy = await q(
        `select q.key, a.source_id::text as source_id from app.question q
           join app.answer a on a.brand_id = q.brand_id and a.question_id = q.id where q.brand_id = $1`,
        [cc.brandId],
      )
      const sourceOf = new Map(statedBy.map((r) => [r.source_id, r.key]))
      for (const fact of facts) {
        expect(fact).toMatchObject({ confirmed_by: cc.adminId, decided_by: cc.adminId, why: CUSTOMER_WHY })
        expect(fact.days).toBeGreaterThanOrEqual(89)
        expect(fact.days).toBeLessThanOrEqual(91)
        expect(fact.source_ids).toHaveLength(1)
        expect(sourceOf.has(fact.source_ids[0])).toBe(true)
      }
      // The keys left out: preferences, the competitors and the rules stay answers, and no rule is made of them.
      const factKeys = facts.map((f) => sourceOf.get(f.source_ids[0])).sort()
      expect(factKeys).toEqual(
        ['business_name', 'differentiators', 'main_products', 'places_served', 'what_they_sell'].sort(),
      )
      expect(await q('select 1 from app.safety_rule where brand_id = $1', [cc.brandId])).toEqual([])
      const decided = await q(
        `select count(*)::int as n from audit.log where chain_key = $1 and action = 'onboarding.suggestion_decided'`,
        [cc.brandId],
      )
      expect(decided).toEqual([{ n: 5 }])
    })

    it('skips a fact already in force in other spacing or case, and finishes', async () => {
      const cc = await selfServe(true)
      const twin = 'places served:  PUNE, mumbai.'
      await q(
        `insert into app.verified_fact (brand_id, statement, fact_hash, source_ids, confirmed_by, review_date)
         values ($1, $2, $3, '{}', $4, current_date + 30)`,
        [cc.brandId, twin, factHash(twin), cc.adminId],
      )
      const needed = {
        business_name: ALL.business_name,
        what_they_sell: ALL.what_they_sell,
        main_products: 'Vegetables',
        audiences: ALL.audiences,
        places_served: ALL.places_served,
      }
      await answerAndFinish(cc, needed)
      const facts = await factsOf(cc.brandId)
      expect(facts.map((f) => f.statement).sort()).toEqual(
        [
          'Business name: Greenleaf Organics.',
          'Main products and services: Vegetables.',
          'What the business sells: Certified organic produce, delivered weekly.',
        ].sort(),
      )
      expect(
        await q(`select statement from app.verified_fact where brand_id = $1 and fact_hash = $2`, [
          cc.brandId,
          factHash(twin),
        ]),
      ).toEqual([{ statement: twin }])
    })

    it('makes nothing twice when run again, and nothing for a business the platform team runs', async () => {
      const cc = await selfServe(true)
      await answerAndFinish(cc, ALL)
      const before = await factsOf(cc.brandId)
      const again = await withBrand(stack.appPool, cc.brandId, (client) =>
        confirmCustomerFacts(client, { audit: stack.audit }, { brandId: cc.brandId, now: new Date() }),
      )
      expect(again).toEqual({ confirmed: 0 })
      expect(await factsOf(cc.brandId)).toEqual(before)
      expect(
        await q(`select count(*)::int as n from app.suggestion where brand_id = $1 and step = 'fact'`, [
          cc.brandId,
        ]),
      ).toEqual([{ n: 5 }])
      const owned = await cast(stack, 'cqf')
      const none = await withBrand(stack.appPool, owned.brandId, (client) =>
        confirmCustomerFacts(client, { audit: stack.audit }, { brandId: owned.brandId, now: new Date() }),
      )
      expect(none).toEqual({ confirmed: 0 })
    })

    it('tells Ideas and scripts exactly which answers become facts, and that opening hours are not asked', () => {
      // The questions whose answer is a fact, in the words the refusal uses (the name is always answered).
      const words: Record<string, string | null> = {
        business_name: null,
        what_they_sell: 'what you sell',
        main_products: 'main products or services',
        certifications: 'certifications',
        places_served: 'the places you serve',
        differentiators: 'what only you sell',
      }
      const factKeys = CUSTOMER_QUESTIONS.map((x) => x.key).filter(
        (key) => customerFactStatement(key, 'Something') !== null,
      )
      expect(factKeys.sort()).toEqual(Object.keys(words).sort())
      for (const word of Object.values(words)) {
        if (word !== null) expect(FACTS_FROM_QUESTIONNAIRE).toContain(word)
      }
      expect(CUSTOMER_QUESTIONS.some((x) => /hours/i.test(x.text))).toBe(false)
      expect(FACTS_FROM_QUESTIONNAIRE).toContain('does not ask for opening hours yet')
    })

    it('words each fact as one short plain sentence', () => {
      expect(customerFactStatement('places_served', '  Pune,\n Mumbai ')).toBe('Places served: Pune; Mumbai.')
      expect(customerFactStatement('business_name', 'Greenleaf!')).toBe('Business name: Greenleaf!')
      expect(customerFactStatement('certifications', 'n/a')).toBeNull()
      expect(customerFactStatement('certifications', '  ')).toBeNull()
      expect(customerFactStatement('tone_of_voice', 'Playful')).toBeNull()
      expect(customerFactStatement('never_say', 'Never say cheapest.')).toBeNull()
      const long = customerFactStatement('main_products', 'Organic vegetables and fruit '.repeat(20))!
      expect(long.length).toBeLessThanOrEqual(300)
      expect(long.startsWith('Main products and services: Organic vegetables')).toBe(true)
      expect(long.endsWith('…')).toBe(true)
      expect(long).not.toMatch(/\s…$/)
    })
  })

  describe('part 6, connect accounts', () => {
    const bought = {
      services: ['seo'],
      platforms: [
        { key: 'meta', organic: true, paid: true, adCapInr: 20000 },
        { key: 'linkedin', organic: true, paid: false },
      ],
      content: 'own',
      aiTools: [],
    }
    const NEEDED = ['business_name', 'what_they_sell', 'main_products', 'audiences', 'places_served']
    async function withPlatforms(): Promise<Cast> {
      const cc = await selfServe(true)
      await q('update app.checkout_order set selection = $2::jsonb where brand_id = $1', [
        cc.brandId,
        JSON.stringify(bought),
      ])
      return cc
    }
    async function answerNeeded(cc: Cast) {
      const read = await cc.admin.request('GET', url(cc.brandId))
      for (const key of NEEDED) {
        await cc.admin.request('PUT', url(cc.brandId, `/answers/${idOf(read, key)}`), {
          body: { value: `${key} done` },
        })
      }
    }

    it('is only there for a business that bought a platform, and is needed before the agents start', async () => {
      const none = await c.admin.request('GET', url(c.brandId))
      expect(none.json.parts.map((p: { id: number }) => p.id)).toEqual([1, 2, 3, 4, 5])
      const cc = await withPlatforms()
      const res = await cc.admin.request('GET', url(cc.brandId))
      const part = res.json.parts.at(-1)
      expect(part).toMatchObject({
        id: 6,
        title: 'Connect accounts',
        kind: 'accounts',
        needed: true,
        done: false,
        answered: 0,
        questions: [],
      })
      expect(res.json.parts[0].kind).toBe('questions')
    })

    it('names what was bought, from the order lines, for the "parts shown because of what you bought" line', async () => {
      const cc = await withPlatforms()
      await q(
        `insert into app.checkout_order_line (brand_id, order_id, service_key, label, amount_inr_micros)
         select brand_id, id, 'meta', 'Instagram and Facebook (Meta)', 3500000000 from app.checkout_order where brand_id = $1`,
        [cc.brandId],
      )
      const res = await cc.admin.request('GET', url(cc.brandId))
      expect(res.json.paid.labels).toEqual(['Instagram and Facebook (Meta)'])
    })

    it('counts the platforms the customer has chosen, and holds Start my agents back until all are chosen', async () => {
      const cc = await withPlatforms()
      await answerNeeded(cc)
      const before = await cc.admin.request('GET', url(cc.brandId))
      expect(before.json.parts.slice(0, 5).every((p: { done: boolean }) => p.done)).toBe(true)
      expect(before.json.canStart).toBe(false)
      const early = await cc.admin.request('POST', url(cc.brandId, '/finish'), { body: {} })
      expect(early.status).toBe(409)
      expect(early.json.error.code).toBe('needed_parts')
      await cc.admin.request('PUT', api(cc.brandId, '/accounts/meta'), { body: { mode: 'gvcc' } })
      const half = await cc.admin.request('GET', url(cc.brandId))
      expect(half.json.parts.at(-1)).toMatchObject({ done: false, answered: 1 })
      await cc.admin.request('PUT', api(cc.brandId, '/accounts/linkedin'), {
        body: { mode: 'own', handle: 'Greenleaf' },
      })
      const all = await cc.admin.request('GET', url(cc.brandId))
      expect(all.json.parts.at(-1)).toMatchObject({ done: true, answered: 2 })
      expect(all.json.canStart).toBe(true)
      const done = await cc.admin.request('POST', url(cc.brandId, '/finish'), { body: {} })
      expect(done.status).toBe(200)
    })
  })
})
