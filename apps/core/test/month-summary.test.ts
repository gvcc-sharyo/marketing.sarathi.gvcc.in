import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { textOf } from './pdf-fixtures.ts'
import { api, cast, readsStack, seedAwaiting, type Cast } from './reads-support.ts'
import type { Stack } from './support.ts'

let stack: Stack
let c: Cast
let other: Cast
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows

const summary = async (who: Cast['viewer'], brandId: string, month = '2026-10') =>
  who.request('GET', api(brandId, `/month-summary?month=${month}`))

// A slot on a day, linked to a post whose current version is in the given state.
async function slot(brandId: string, planId: string, day: string, state: string, post?: string) {
  let itemId: string | null = null
  if (post) {
    const versionId = await seedAwaiting(stack, brandId, new Date('2026-10-01T00:00:00Z'))
    const client = await stack.db.admin.connect()
    try {
      await client.query('set session_replication_role = replica')
      await client.query('update app.content_version_state set state = $2 where content_version_id = $1', [
        versionId,
        post,
      ])
      const item = await client.query(
        `update app.content_item i set current_version_id = v.id from app.content_version v
          where v.id = $1 and i.id = v.content_item_id returning i.id`,
        [versionId],
      )
      itemId = item.rows[0].id as string
    } finally {
      await client.query('reset session_replication_role')
      client.release()
    }
  }
  await q(
    `insert into app.content_plan_slot (brand_id, plan_id, channel, day, theme, topic, state, content_item_id)
     values ($1, $2, 'instagram', $3, 't', $4, $5, $6)`,
    [brandId, planId, day, `${day} ${state} ${post ?? ''}`, state, itemId],
  )
}

const probe = (named: number) => ({
  question: 'Who sells organic vegetables in Pune?',
  answer: 'An answer.',
  sources: [],
  named: named > 0,
  namedSentence: null,
  cited: false,
  otherDomains: [],
  competitorsNamed: named === 1 ? ['old.example'] : ['greens.example'],
  notMeasured: false,
  timesAsked: 3,
  timesNamed: named,
  timesCited: 0,
})

const report = (brandId: string, at: string, score: number, named: number) =>
  q(
    `insert into app.site_report (brand_id, state, site_url, business_name, score, probes, findings, created_at, finished_at)
     values ($1, 'ready', 'https://x.example', 'X', $2, $3::jsonb, $4::jsonb, $5, $5)`,
    [
      brandId,
      score,
      JSON.stringify([probe(named)]),
      JSON.stringify([
        { id: 'small', severity: 'low', title: 'Images lack words.', evidence: { urls: [], value: null } },
        {
          id: 'big',
          severity: 'high',
          title: 'Home page has no title.',
          evidence: { urls: [], value: null },
        },
      ]),
      at,
    ],
  )

beforeAll(async () => {
  stack = await readsStack()
  c = await cast(stack, 'ms')
  other = await cast(stack, 'mt')
  const planId = (
    await q(
      `insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, '2026-10-05', 'system') returning id`,
      [c.brandId],
    )
  )[0].id as string
  await slot(c.brandId, planId, '2026-10-05', 'awaiting_approval', 'published')
  await slot(c.brandId, planId, '2026-10-06', 'awaiting_approval', 'awaiting_approval')
  await slot(c.brandId, planId, '2026-10-07', 'planned')
  await slot(c.brandId, planId, '2026-10-08', 'stopped')
  await slot(c.brandId, planId, '2026-09-30', 'planned')
  // 30 September 20:00 UTC is already 1 October in India.
  for (const [decision, at] of [
    ['approved', '2026-09-30T20:00:00Z'],
    ['approved', '2026-10-10T10:00:00Z'],
    ['changes_requested', '2026-10-11T10:00:00Z'],
    ['rejected', '2026-09-30T10:00:00Z'],
  ] as const) {
    const versionId = await seedAwaiting(stack, c.brandId, new Date(at))
    await q(
      `insert into app.approval (brand_id, content_version_id, version_hash, hash_scheme, decision, decided_by, decided_at)
       values ($1, $2, 'h', 'cv1', $3, $4, $5)`,
      [c.brandId, versionId, decision, c.adminId, at],
    )
  }
  await report(c.brandId, '2026-09-20T10:00:00Z', 62, 1)
  await report(c.brandId, '2026-10-03T10:00:00Z', 71, 2)
  await q(
    `insert into app.brand_service (brand_id, service_key, state, period_start, period_end)
     values ($1, 'seo', 'working', '2026-10-01', '2026-10-31')`,
    [c.brandId],
  )
}, 120_000)
afterAll(async () => stack?.close())

describe('the month in summary', () => {
  it('counts the posts, the decisions of the India month, the website check and the renewal date', async () => {
    const res = await summary(c.viewer, c.brandId)
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({
      month: '2026-10',
      posts: { planned: 3, posted: 1, waiting: 1 },
      decisions: { approved: 2, changesRequested: 1, rejected: 0 },
      website: {
        score: 71,
        scoreChange: 9,
        asked: 3,
        named: 2,
        openCount: 2,
        toFix: ['Home page has no title.', 'Images lack words.'],
        competitors: [{ name: 'greens.example', questions: 1 }],
        questions: 1,
      },
      renewsOn: '2026-10-31',
    })
  })

  it('says there was no website check in a month without one, and shows nothing of another month', async () => {
    const res = await summary(c.viewer, c.brandId, '2026-08')
    expect(res.json).toMatchObject({
      posts: { planned: 0, posted: 0, waiting: 0 },
      decisions: { approved: 0, changesRequested: 0, rejected: 0 },
      website: null,
    })
  })

  it('refuses a month that is not one, and a person of another business', async () => {
    expect((await summary(c.viewer, c.brandId, '2026-13')).status).toBe(400)
    expect((await summary(other.viewer, c.brandId)).status).toBe(404)
  })
})

describe('the month as a PDF', () => {
  const pdf = (who: Cast['viewer'], month: string) =>
    who.request('GET', api(c.brandId, `/month-summary/pdf?month=${month}`))
  // Wrapped lines are joined, so a sentence reads whole.
  const words = async (bytes: Buffer) => (await textOf(bytes)).text.replace(/\n/g, ' ')

  it('downloads with the same figures as the screen, in words', async () => {
    const res = await pdf(c.viewer, '2026-10')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="monthly-report-2026-10.pdf"')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    const name = (await q('select name from app.brand where id = $1', [c.brandId]))[0].name as string
    const text = await words(res.bytes)
    for (const line of [
      'Monthly report: October 2026',
      name,
      '1 of 3 planned posts went out.',
      'Your website scored 71 out of 100, up 9.',
      'AI assistants named you in 2 of 3 answers.',
      'Approved: 2',
      'Sent back for changes: 1',
      'Turned down: 0',
      'greens.example, named in the answers to 1 of 1 questions',
      'Home page has no title.',
      '2 things to fix in all.',
      'Your services are paid until 31 October 2026.',
      'Visits from your posts are not measured yet, so none are shown.',
    ])
      expect(text).toContain(line)
  })

  it('leaves out a name it cannot print, rather than printing question marks', async () => {
    const was = (await q('select name from app.brand where id = $1', [c.brandId]))[0].name as string
    await q('update app.brand set name = $2 where id = $1', [c.brandId, 'शर्मा स्वीट्स'])
    try {
      const text = await words((await pdf(c.viewer, '2026-10')).bytes)
      expect(text).toContain('Monthly report: October 2026')
      expect(text).not.toContain('??')
    } finally {
      await q('update app.brand set name = $2 where id = $1', [c.brandId, was])
    }
  })

  it('leaves out what a month did not have', async () => {
    const text = await words((await pdf(c.viewer, '2026-08')).bytes)
    expect(text).toContain('No posts were planned this month.')
    expect(text).toContain('No website check was made this month.')
    expect(text).not.toContain('What to fix')
    expect(text).not.toContain('Competitors')
  })

  it('refuses a month that is not one, and a person of another business', async () => {
    expect((await pdf(c.viewer, '2026-13')).status).toBe(400)
    expect((await pdf(other.viewer, '2026-10')).status).toBe(404)
  })
})

describe('the last weeks in figures', () => {
  const weeks = (who: Cast['viewer'], brandId: string) => who.request('GET', api(brandId, '/week-summaries'))

  it('counts each India week’s planned and published posts and approvals, newest first', async () => {
    const res = await weeks(c.viewer, c.brandId)
    expect(res.status).toBe(200)
    expect(res.json.weeks).toEqual([
      { weekStart: '2026-10-05', planned: 3, posted: 1, approved: 1 },
      // The approval of 30 September 20:00 UTC is Thursday 1 October in India.
      { weekStart: '2026-09-28', planned: 1, posted: 0, approved: 1 },
    ])
  })

  it('has no week for a business with nothing recorded, and refuses a person of another', async () => {
    expect((await weeks(other.viewer, other.brandId)).json.weeks).toEqual([])
    expect((await weeks(other.viewer, c.brandId)).status).toBe(404)
  })
})
