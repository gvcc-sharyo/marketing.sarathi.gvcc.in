import { agentFilesHash } from '@mkt/db'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { monthlyReportsDue } from '../src/reports/monthly.ts'
import type { ReportDeps } from '../src/reports/service.ts'
import { factHash } from '../src/onboarding/suggestions.ts'
import { addBrand, addUser, createStack, type Stack } from './support.ts'

const dir = (name: string) => fileURLToPath(new URL(`../../../agents/${name}`, import.meta.url))
const AGENTS = ['report_questions', 'report_probe', 'report_explain']

let stack: Stack
let deps: ReportDeps
let n = 0
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows

// Rows are stamped by the database's real clock, so the clock these tests hand the tick is a day in the first week
// of the real current month in India (the 3rd, 11:30 there) or of the month after it: the month the rows were made in
// never depends on which day the suite runs.
const thirdOf = (monthsAhead: number) => {
  const ist = new Date(Date.now() + 5.5 * 3_600_000)
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + monthsAhead, 3, 6, 0, 0))
}
const clock = (now: Date): ReportDeps => ({ ...deps, now: () => now })
const THIS_MONTH = thirdOf(0)
const NEXT_MONTH = thirdOf(1)

async function business(
  slug: string,
  options: { service?: [string, string] | null; site?: string | null; status?: string; kind?: string } = {},
): Promise<string> {
  const id = await addBrand(stack, `${slug}-${(n += 1)}`)
  const service = options.service === undefined ? (['seo', 'working'] as [string, string]) : options.service
  const site = options.site === undefined ? `https://${slug}.example` : options.site
  await q(`update app.brand set status = $2, kind = $3, site_url = $4 where id = $1`, [
    id,
    options.status ?? 'active',
    options.kind ?? 'customer',
    site,
  ])
  if (service) {
    await q(`insert into app.brand_service (brand_id, service_key, state) values ($1, $2, $3)`, [
      id,
      service[0],
      service[1],
    ])
  }
  return id
}

const monthlyRows = (brandId: string) =>
  q(`select * from app.site_report where brand_id = $1 and source = 'monthly' order by created_at`, [brandId])

let seo: string
let geo: string
let paused: string
let noSite: string
let closed: string
let offboarding: string
let prospect: string
let ended: string
let bought: string

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true })
  if (!stack.jobs) throw new Error('withQueue')
  const jobs = stack.jobs
  deps = {
    queue: jobs.queue,
    backlogLimit: jobs.backlogLimit,
    audit: jobs.audit,
    now: () => THIS_MONTH,
    ceilingUsdMicros: 1_000_000n,
  }
  for (const agent of AGENTS) {
    await q(
      `insert into app.agent_definition_version (agent, version, model, effort, files_hash, live)
       values ($1, 1, 'claude-sonnet-5-5', 'low', $2, true)`,
      [agent, agentFilesHash(dir(agent))],
    )
  }
  await q(
    `insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, search_micros, source)
     values ('claude-sonnet-5-5', current_date - 90, 4000000, 20000000, 200000, 5000000, 10000, 'test')`,
  )
  seo = await business('seo-shop')
  geo = await business('geo-shop', { service: ['geo', 'setting_up'] })
  // The business's confirmed facts go to the question writer for a site with no readable text. A replaced fact does not.
  const who = await addUser(stack, {
    email: 'owner@monthly.test',
    password: 'correct horse battery',
    platformOwner: true,
  })
  for (const [statement, status] of [
    ['Places served: Pune, Mumbai.', 'active'],
    ['An old claim that was replaced.', 'superseded'],
  ] as const) {
    await q(
      `insert into app.verified_fact (brand_id, statement, fact_hash, source_ids, confirmed_by, review_date, status)
       values ($1, $2, $3, '{}', $4, current_date + 90, $5)`,
      [geo, statement, factHash(statement), who, status],
    )
  }
  paused = await business('paused-shop', { service: ['seo', 'paused'] })
  noSite = await business('nosite-shop', { site: null })
  closed = await business('closed-shop', { status: 'closed' })
  offboarding = await business('leaving-shop', { status: 'offboarding' })
  prospect = await business('prospect-shop', { kind: 'prospect' })
  ended = await business('ended-shop', { service: ['seo', 'ended'] })
  bought = await business('social-only-shop', { service: ['meta', 'working'] })
}, 120_000)
afterAll(async () => stack?.close())

describe('the monthly website check', () => {
  it('starts nothing after the 7th of the month in India', async () => {
    const eighth = new Date(THIS_MONTH.getTime() + 5 * 86_400_000)
    expect(await monthlyReportsDue(stack.appPool, clock(eighth))).toEqual({
      started: 0,
      alreadyDone: 0,
      skipped: [],
    })
    expect(await q(`select 1 from app.site_report where source = 'monthly'`)).toHaveLength(0)
  })

  it('starts a fresh report for each business with SEO or GEO, and skips the others with a reason', async () => {
    const done = await monthlyReportsDue(stack.appPool, clock(THIS_MONTH))
    expect(done.started).toBe(2)
    expect(done.alreadyDone).toBe(0)
    // A business that paused its search services is never picked; the one with no website is named.
    expect(done.skipped).toEqual([{ brandId: noSite, code: 'no_site' }])
    for (const brandId of [seo, geo]) {
      const rows = await monthlyRows(brandId)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ state: 'queued', rerun_of: null, created_by: null })
    }
    for (const brandId of [paused, noSite, closed, offboarding, prospect, ended, bought]) {
      expect(await q(`select 1 from app.site_report where brand_id = $1`, [brandId])).toHaveLength(0)
    }
  })

  it('the job is a system job for that business with its own website, no questions yet and no stored crawl', async () => {
    const [row] = await monthlyRows(seo)
    const jobs = await q('select agent, input from app.job_input where run_id = $1', [row.run_id])
    expect(jobs).toHaveLength(1)
    expect(jobs[0].agent).toBe('report_probe')
    expect(jobs[0].input.input.siteUrl).toBe(`https://seo-shop.example`)
    expect(jobs[0].input.input.businessName).toMatch(/^seo-shop/)
    expect(jobs[0].input.questions).toBeNull()
    expect(jobs[0].input.reuse).toBeNull()
    expect(jobs[0].input.ceilingUsdMicros).toBe('1000000')
    const run = await q('select started_by_kind, started_by_id from app.run where id = $1', [row.run_id])
    expect(run[0]).toEqual({ started_by_kind: 'system', started_by_id: null })
    const audit = await q(
      `select actor_kind, detail from audit.log where action = 'report.started' and subject = $1`,
      [row.id],
    )
    expect(audit[0].actor_kind).toBe('system')
    expect(audit[0].detail.source).toBe('monthly')
  })

  it('does not start a second one in the same month, even on a later day', async () => {
    const later = new Date(THIS_MONTH.getTime() + 2 * 86_400_000)
    const done = await monthlyReportsDue(stack.appPool, clock(later))
    expect(done.started).toBe(0)
    expect(done.alreadyDone).toBe(2)
    expect(await monthlyRows(seo)).toHaveLength(1)
    expect(await monthlyRows(geo)).toHaveLength(1)
  })

  it('next month asks the same questions, competitors and names as the last finished report, as a fresh report', async () => {
    const [first] = await monthlyRows(seo)
    await q(
      `update app.site_report set state = 'ready', questions = $2::jsonb, competitors = '{rival.in}',
              other_names = '{Seo Traders}', place = 'Pune', score = 50, findings = '[]'::jsonb, finished_at = now()
        where id = $1`,
      [first.id, JSON.stringify(['Which film is best?', 'Who installs film in Pune?'])],
    )
    await q(`update app.site_report set state = 'failed', finished_at = now() where brand_id = $1`, [geo])
    const done = await monthlyReportsDue(stack.appPool, clock(NEXT_MONTH))
    expect(done.started).toBe(2)
    const rows = await monthlyRows(seo)
    expect(rows).toHaveLength(2)
    const job = (await q('select input from app.job_input where run_id = $1', [rows[1].run_id]))[0].input
    expect(job.questions).toEqual(['Which film is best?', 'Who installs film in Pune?'])
    expect(job.input).toMatchObject({ competitors: ['rival.in'], otherNames: ['Seo Traders'], place: 'Pune' })
    expect(job.reuse).toBeNull()
    expect(rows[1].rerun_of).toBeNull()
    // A business with no finished report before gets the writer's own questions.
    const geoJob = (
      await q('select input from app.job_input where run_id = $1', [(await monthlyRows(geo))[1].run_id])
    )[0].input
    expect(geoJob.questions).toBeNull()
    expect(geoJob.facts).toEqual(['Places served: Pune, Mumbai.'])
    expect(job.facts).toBeUndefined()
  })

  it('keeps each business to its own data', async () => {
    const [, second] = await monthlyRows(seo)
    const [, geoSecond] = await monthlyRows(geo)
    expect(second.site_url).toBe('https://seo-shop.example')
    expect(geoSecond.site_url).toBe('https://geo-shop.example')
    expect(second.competitors).toEqual(['rival.in'])
    expect(geoSecond.competitors).toEqual([])
  })

  it('tries again when this month’s check failed, and stops after three failures', async () => {
    const brandId = await business('flaky-shop')
    const now = clock(thirdOf(2))
    for (let i = 0; i < 3; i += 1) {
      const done = await monthlyReportsDue(stack.appPool, now)
      expect(done.skipped.map((s) => s.brandId)).not.toContain(brandId)
      // Put the rows in the month the tick was told it is, as the database stamped them with the real clock.
      await q(
        `update app.site_report set state = 'failed', finished_at = now(), created_at = $2 where brand_id = $1`,
        [brandId, thirdOf(2)],
      )
      expect((await monthlyRows(brandId)).length).toBe(i + 1)
    }
    const stopped = await monthlyReportsDue(stack.appPool, now)
    expect(stopped.skipped).toContainEqual({ brandId, code: 'keeps_failing' })
    expect(await monthlyRows(brandId)).toHaveLength(3)
  })

  it('a business whose owner-started report is still running is skipped without stopping the others', async () => {
    const busy = await business('busy-shop')
    const fine = await business('fine-shop')
    await q(
      `insert into app.site_report (brand_id, state, site_url, business_name) values ($1, 'running', 'https://busy-shop.example', 'Busy')`,
      [busy],
    )
    const done = await monthlyReportsDue(stack.appPool, clock(thirdOf(3)))
    expect(done.skipped).toContainEqual({ brandId: busy, code: 'report_running' })
    expect(await monthlyRows(fine)).toHaveLength(1)
    expect(await monthlyRows(busy)).toHaveLength(0)
  })
})
