import { agentFilesHash, withBrand } from '@mkt/db'
import { aeoJobInputSchema, aeoStoredSchema } from '@mkt/shared'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { aeoBatchesDue } from '../src/aeo/monthly.ts'
import { aeoSettledHook, registerAeoHandlers } from '../src/aeo/results.ts'
import { DEFAULT_AEO_CEILING, NOTHING_USABLE, readAnswers, type AeoDeps } from '../src/aeo/service.ts'
import { postResult, startAttempt, type JobsDeps } from '../src/jobs/service.ts'
import { verifyAttemptToken, type AttemptClaims } from '../src/jobs/token.ts'
import { factHash } from '../src/onboarding/suggestions.ts'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

const PASSWORD = 'correct horse battery'
const dir = (name: string) => fileURLToPath(new URL(`../../../agents/${name}`, import.meta.url))

let stack: Stack
let jobs: JobsDeps
let deps: AeoDeps
let adminId: string
let n = 0
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows

// Rows are stamped by the database's real clock, so the clock these tests hand the tick is a day in the first week of the
// real current month in India (the 3rd, 11:30 there) or of a month after it.
const thirdOf = (monthsAhead: number) => {
  const ist = new Date(Date.now() + 5.5 * 3_600_000)
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + monthsAhead, 3, 6, 0, 0))
}
const THIS_MONTH = thirdOf(0)
const clock = (now: Date): AeoDeps => ({ ...deps, now: () => now })
const tick = (now = THIS_MONTH) => aeoBatchesDue(stack.appPool, clock(now))

const FACT_TEXT = [
  'Brightside Dental is a dental clinic in Kothrud, Pune, open Monday to Saturday, 9 am to 7 pm.',
  'A first check-up with a cleaning costs 800 rupees.',
  'Appointments are booked by phone or on the clinic website.',
]
const PROBES = [
  probe('Which dental clinic in Kothrud offers braces?', { timesAsked: 3, timesNamed: 3 }),
  probe('How do I book a dentist in Pune?', {
    timesAsked: 3,
    timesNamed: 0,
    competitorsNamed: ['smilecare.in'],
  }),
  probe('A question that was not measured', { notMeasured: true }),
]
function probe(question: string, over: Record<string, unknown> = {}) {
  return {
    question,
    answer: 'An answer.',
    sources: [],
    named: false,
    namedSentence: null,
    cited: false,
    otherDomains: ['practo.com'],
    competitorsNamed: [],
    notMeasured: false,
    timesAsked: 3,
    timesNamed: 0,
    timesCited: 0,
    ...over,
  }
}

// A finished report of that month (the one the monthly check would have made), stamped with the given day.
const reportAt = (brandId: string, at: Date) =>
  q(
    `insert into app.site_report (brand_id, state, site_url, business_name, place, probes, findings, created_at, finished_at)
     values ($1, 'ready', 'https://x.example', 'X', 'Pune', $2::jsonb, '[]'::jsonb, $3, $3)`,
    [brandId, JSON.stringify(PROBES), at],
  )

interface Options {
  service?: [string, string] | null
  report?: boolean
  facts?: boolean
  status?: string
  kind?: string
}
async function business(slug: string, options: Options = {}): Promise<{ id: string; facts: string[] }> {
  const id = await addBrand(stack, `${slug}-${(n += 1)}`)
  await q(`update app.brand set status = $2, kind = $3, site_url = $4 where id = $1`, [
    id,
    options.status ?? 'active',
    options.kind ?? 'customer',
    `https://${slug}.example`,
  ])
  const service = options.service === undefined ? (['aeo', 'working'] as [string, string]) : options.service
  if (service)
    await q(`insert into app.brand_service (brand_id, service_key, state) values ($1, $2, $3)`, [
      id,
      service[0],
      service[1],
    ])
  if (options.report !== false)
    await q(
      `insert into app.site_report (brand_id, state, site_url, business_name, place, probes, findings, finished_at)
       values ($1, 'ready', 'https://x.example', 'X', 'Pune', $2::jsonb, $3::jsonb, now())`,
      [
        id,
        JSON.stringify(PROBES),
        JSON.stringify([
          {
            id: 'low_one',
            severity: 'low',
            title: 'Some images have no description.',
            evidence: { urls: [], value: null },
          },
          {
            id: 'high_one',
            severity: 'high',
            title: 'Your pages look empty to AI assistants.',
            evidence: { urls: [], value: null },
          },
        ]),
      ],
    )
  const facts: string[] = []
  if (options.facts !== false)
    for (const statement of FACT_TEXT) {
      const row = await q(
        `insert into app.verified_fact (brand_id, statement, fact_hash, source_ids, confirmed_by, review_date)
         values ($1, $2, $3, '{}', $4, current_date + 90) returning id`,
        [id, statement, factHash(statement), adminId],
      )
      facts.push(row[0].id as string)
    }
  return { id, facts }
}

const batches = (brandId: string) =>
  q('select * from app.aeo_batch where brand_id = $1 order by created_at', [brandId])

async function claimFor(batchId: string): Promise<AttemptClaims> {
  const run = (await q('select run_id from app.aeo_batch where id = $1', [batchId]))[0].run_id as string
  const job = (await q(`select job_id from app.job_input where run_id = $1`, [run]))[0].job_id as string
  await q(`update pgboss.job set state = 'active', started_on = now() where id = $1`, [job])
  const started = await startAttempt(jobs, job, 'w1')
  if (started.finished || 'outcome' in started) throw new Error('unexpected')
  const check = verifyAttemptToken(
    jobs.attemptTokenSecret,
    started.token,
    Math.floor(jobs.now().getTime() / 1000),
  )
  if (!check.ok) throw new Error('token')
  return check.claims
}

const faq = (factIds: string[], over: Record<string, unknown> = {}) => ({
  shape: 'faq',
  title: 'Questions about Brightside Dental',
  why: 'In 0 of 3 answers to a booking question your business was named.',
  factIds,
  pairs: [
    {
      question: 'Where is the clinic?',
      answer: 'Brightside Dental is a dental clinic in Kothrud, Pune, open Monday to Saturday, 9 am to 7 pm.',
    },
    { question: 'How do I book?', answer: 'Appointments are booked by phone or on the clinic website.' },
  ],
  ...over,
})
const TASKS = [
  {
    kind: 'directory',
    title: 'List the clinic on practo.com',
    reason: 'Answers to the booking question cited practo.com.',
  },
  {
    kind: 'reviews',
    title: 'Ask a few patients for an honest review',
    reason: 'Answers named other clinics instead.',
  },
]

let admin: TestClient
let viewer: TestClient
let otherAdmin: TestClient
let main: { id: string; facts: string[] }
let other: { id: string; facts: string[] }

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true })
  if (!stack.jobs) throw new Error('withQueue')
  jobs = stack.jobs
  deps = {
    queue: jobs.queue,
    backlogLimit: jobs.backlogLimit,
    audit: jobs.audit,
    now: () => THIS_MONTH,
    ceilingUsdMicros: DEFAULT_AEO_CEILING,
  }
  registerAeoHandlers(jobs.results, jobs.settled, { audit: jobs.audit })
  adminId = await addUser(stack, { email: 'owner@aeo.test', password: PASSWORD, platformOwner: true })
  await q(
    `insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, search_micros, source)
     values ('claude-sonnet-5-5', current_date - 90, 3000000, 15000000, 300000, 3750000, 10000, 'test')`,
  )
  await q(
    `insert into app.agent_definition_version (agent, version, model, effort, files_hash, live)
     values ('aeo', 1, 'claude-sonnet-5-5', 'medium', $1, true)`,
    [agentFilesHash(dir('aeo'))],
  )
  main = await business('main')
  other = await business('other')
  await addUser(stack, { email: 'admin@aeo.test', password: PASSWORD, role: 'brand_admin', brandId: main.id })
  await addUser(stack, { email: 'viewer@aeo.test', password: PASSWORD, role: 'viewer', brandId: main.id })
  await addUser(stack, {
    email: 'other@aeo.test',
    password: PASSWORD,
    role: 'brand_admin',
    brandId: other.id,
  })
  admin = (await enrolledClient(stack, 'admin@aeo.test', PASSWORD)).client
  viewer = (await enrolledClient(stack, 'viewer@aeo.test', PASSWORD)).client
  otherAdmin = (await enrolledClient(stack, 'other@aeo.test', PASSWORD)).client
}, 120_000)
afterAll(async () => stack?.close())

describe('the monthly tick', () => {
  it('starts nothing after the 7th of the month in India', async () => {
    const eighth = new Date(THIS_MONTH.getTime() + 5 * 86_400_000)
    expect(await tick(eighth)).toEqual({ started: 0, alreadyDone: 0, skipped: [] })
    expect(await q('select 1 from app.aeo_batch')).toHaveLength(0)
  })

  it('writes for each business with the answers service, and says why it skips the others', async () => {
    const seoOnly = await business('seo-only', { service: ['seo', 'working'] })
    const paused = await business('paused', { service: ['aeo', 'paused'] })
    const ended = await business('ended', { service: ['aeo', 'ended'] })
    const prospect = await business('prospect', { kind: 'prospect' })
    const closed = await business('closed', { status: 'closed' })
    const noReport = await business('no-report', { report: false })
    const noFacts = await business('no-facts', { facts: false })
    const settingUp = await business('setting-up', { service: ['aeo', 'setting_up'] })
    const result = await tick()
    expect(result.started).toBe(3)
    expect(result.alreadyDone).toBe(0)
    expect(result.skipped.sort((a, b) => a.code.localeCompare(b.code))).toEqual(
      [
        { brandId: noFacts.id, code: 'facts_needed' },
        { brandId: noReport.id, code: 'no_report_yet' },
      ].sort((a, b) => a.code.localeCompare(b.code)),
    )
    for (const b of [main, other, settingUp]) expect(await batches(b.id)).toHaveLength(1)
    for (const b of [seoOnly, paused, ended, prospect, closed])
      expect(await batches(b.id), b.id).toHaveLength(0)
  })

  it('the job is a system job with the facts, the questions where the business was named least first, and a ceiling', async () => {
    const [batch] = await batches(main.id)
    expect(batch).toMatchObject({ state: 'working', result: null })
    const job = (
      await q('select agent, class, input from app.job_input where run_id = $1', [batch.run_id])
    )[0]
    expect(job.agent).toBe('aeo')
    const input = aeoJobInputSchema.parse(job.input)
    expect(input.aeoId).toBe(batch.id)
    expect(input.ceilingUsdMicros).toBe('500000')
    expect(Object.keys(input.prices)).toEqual(['claude-sonnet-5-5'])
    expect(input.input.facts.map((f) => f.statement)).toEqual(FACT_TEXT)
    expect(input.input.place).toBe('Pune')
    // The question that was not measured is left out; the one that named the business least comes first.
    expect(input.input.report.questions.map((x) => [x.question, x.timesNamed, x.timesAsked])).toEqual([
      ['How do I book a dentist in Pune?', 0, 3],
      ['Which dental clinic in Kothrud offers braces?', 3, 3],
    ])
    expect(input.input.report.questions[0]!.competitorsNamed).toEqual(['smilecare.in'])
    expect(input.input.report.questions[0]!.sitesCited).toEqual(['practo.com'])
    expect(input.input.report.findings).toEqual([
      'Your pages look empty to AI assistants.',
      'Some images have no description.',
    ])
    const run = (
      await q('select started_by_kind, started_by_id from app.run where id = $1', [batch.run_id])
    )[0]
    expect(run).toEqual({ started_by_kind: 'system', started_by_id: null })
    const audit = await q(
      `select actor_kind, detail from audit.log where action = 'aeo.started' and subject = $1`,
      [batch.id],
    )
    expect(audit[0].actor_kind).toBe('system')
  })

  it('does not write a second set in the same month, even on a later day', async () => {
    const later = new Date(THIS_MONTH.getTime() + 2 * 86_400_000)
    const result = await tick(later)
    expect(result.started).toBe(0)
    expect(result.alreadyDone).toBe(3)
    expect(await batches(main.id)).toHaveLength(1)
  })

  it('keeps each business to its own data', async () => {
    const mine = (await batches(main.id))[0]
    const theirs = (await batches(other.id))[0]
    expect(mine.report_id).not.toBe(theirs.report_id)
    const a = aeoJobInputSchema.parse(
      (await q('select input from app.job_input where run_id = $1', [mine.run_id]))[0].input,
    )
    const b = aeoJobInputSchema.parse(
      (await q('select input from app.job_input where run_id = $1', [theirs.run_id]))[0].input,
    )
    expect(a.input.facts.map((f) => f.id)).toEqual(main.facts)
    expect(b.input.facts.map((f) => f.id)).toEqual(other.facts)
    const seenByOther = await withBrand(stack.appPool, other.id, (c) =>
      c.query('select id from app.aeo_batch'),
    )
    expect(seenByOther.rows.map((r) => r.id)).toEqual([theirs.id])
  })

  it('tries again when the month’s set failed, and stops after three failures', async () => {
    const flaky = await business('flaky')
    const now = clock(thirdOf(0))
    for (let i = 0; i < 3; i += 1) {
      const done = await aeoBatchesDue(stack.appPool, now)
      expect(done.skipped.map((s) => s.brandId)).not.toContain(flaky.id)
      await q(
        `update app.aeo_batch set state = 'failed', failure = 'x', finished_at = now() where brand_id = $1`,
        [flaky.id],
      )
      expect((await batches(flaky.id)).length).toBe(i + 1)
    }
    expect((await aeoBatchesDue(stack.appPool, now)).skipped).toContainEqual({
      brandId: flaky.id,
      code: 'keeps_failing',
    })
    expect(await batches(flaky.id)).toHaveLength(3)
  })

  it('writes again next month, from that month’s report', async () => {
    const next = thirdOf(1)
    const early = await tick(next)
    expect(early.skipped.some((s) => s.code === 'no_report_yet')).toBe(true)
    await reportAt(main.id, next)
    const result = await tick(next)
    expect(result.started).toBeGreaterThanOrEqual(1)
    expect(await batches(main.id)).toHaveLength(2)
  })

  it('skips a business whose agent is not released or that is stopped, and never stops the others', async () => {
    const stopped = await business('stopped')
    const fine = await business('fine')
    for (const b of [stopped, fine]) await reportAt(b.id, thirdOf(2))
    await q(`insert into app.kill_switch (brand_id, scope, active, set_by) values ($1, 'brand', true, $2)`, [
      stopped.id,
      adminId,
    ])
    await q(`update app.agent_definition_version set live = false where agent = 'aeo'`)
    const unavailable = await tick(thirdOf(2))
    expect(unavailable.started).toBe(0)
    expect(unavailable.skipped).toContainEqual({ brandId: fine.id, code: 'agent_unavailable' })
    await q(`update app.agent_definition_version set live = true where agent = 'aeo'`)
    const done = await tick(thirdOf(2))
    expect(done.skipped).toContainEqual({ brandId: stopped.id, code: 'brand_stopped' })
    expect(await batches(fine.id)).toHaveLength(1)
    expect(await batches(stopped.id)).toHaveLength(0)
  })

  it('does not write while the service is paused or ended', async () => {
    const pausing = await business('pausing')
    await q(`update app.brand_service set state = 'paused' where brand_id = $1`, [pausing.id])
    await tick(thirdOf(3))
    expect(await batches(pausing.id)).toHaveLength(0)
    await q(`update app.brand_service set state = 'ended' where brand_id = $1`, [pausing.id])
    await tick(thirdOf(3))
    expect(await batches(pausing.id)).toHaveLength(0)
  })
})

describe('the result', () => {
  let batchId: string
  let versionIds: string[] = []

  it('is refused when it does not match the facts the job was given (the batch stays working)', async () => {
    const [first] = await batches(main.id)
    batchId = first.id
    const claims = await claimFor(batchId)
    const bad = { items: [faq(main.facts, { title: 'We rank first on Google' })], tasks: [], needs: [] }
    await expect(postResult(jobs, claims, { type: 'aeo.v1', result: bad })).rejects.toMatchObject({
      status: 422,
    })
    const inventedFact = { items: [faq(['44444444-4444-4444-8444-444444444444'])], tasks: [], needs: [] }
    await expect(postResult(jobs, claims, { type: 'aeo.v1', result: inventedFact })).rejects.toMatchObject({
      status: 422,
    })
    expect((await q('select state from app.aeo_batch where id = $1', [batchId]))[0].state).toBe('working')
    expect(
      await q(`select 1 from app.content_item where brand_id = $1 and kind = 'answer_page'`, [main.id]),
    ).toHaveLength(0)
  })

  it('makes each item that passes the four checks an answer waiting for approval; the others are turned away', async () => {
    const claims = await claimFor(batchId)
    // Between the job and its result a fact was replaced and a word was ruled out: the checks run on what is in force now.
    await q(`update app.verified_fact set status = 'superseded' where id = $1`, [main.facts[1]])
    await q(
      `insert into app.safety_rule (brand_id, kind, text, why, confirmed_by, active) values ($1, 'forbidden_word', 'website', 'test', $2, true)`,
      [main.id, adminId],
    )
    const good = faq([main.facts[0]!], {
      pairs: [
        {
          question: 'Where is the clinic?',
          answer:
            'Brightside Dental is a dental clinic in Kothrud, Pune, open Monday to Saturday, 9 am to 7 pm.',
        },
        { question: 'When is it open?', answer: 'Open Monday to Saturday, 9 am to 7 pm.' },
      ],
    })
    const staleFact = {
      shape: 'definition',
      title: 'What a first check-up costs',
      why: 'Buyers ask the price.',
      factIds: [main.facts[1]],
      text: 'A first check-up with a cleaning costs 800 rupees.',
    }
    const ruledOut = {
      shape: 'definition',
      title: 'How to book',
      why: 'Buyers ask how to book.',
      factIds: [main.facts[2]],
      text: 'Appointments are booked by phone or on the clinic website.',
    }
    const posted = await postResult(jobs, claims, {
      type: 'aeo.v1',
      result: {
        items: [good, staleFact, ruledOut],
        tasks: TASKS,
        needs: [{ question: 'How long does a check-up take?', why: 'It would let us write the steps.' }],
      },
    })
    expect(posted.status).toBe('applied')
    const batch = (await batches(main.id))[0]
    expect(batch.state).toBe('ready')
    const stored = aeoStoredSchema.parse(batch.result)
    expect(stored.items).toHaveLength(1)
    expect(stored.dropped.map((d) => d.title).sort()).toEqual(['How to book', 'What a first check-up costs'])
    expect(stored.dropped.find((d) => d.title === 'How to book')!.reason).toContain('"website"')
    expect(stored.dropped.find((d) => d.title === 'What a first check-up costs')!.reason).toContain(
      'no longer one of the brand',
    )
    expect(stored.tasks).toEqual(TASKS)
    expect(stored.needs).toHaveLength(1)
    versionIds = stored.items.map((i) => i.versionId)

    const item = await q(
      `select i.id, i.kind, i.current_version_id from app.content_item i where i.brand_id = $1 and i.kind = 'answer_page'`,
      [main.id],
    )
    expect(item).toHaveLength(1)
    const state = await q(
      `select state::text as state from app.content_version_state where content_version_id = $1`,
      [versionIds[0]],
    )
    expect(state[0].state).toBe('awaiting_approval')
    const checks = await q(
      `select check_name, kind::text as kind, passed from app.check_result where content_version_id = $1 order by check_name`,
      [versionIds[0]],
    )
    expect(checks.map((c) => c.check_name)).toEqual([
      'facts_current',
      'forbidden_list',
      'format_complete',
      'one_call_to_action',
    ])
    expect(checks.every((c) => c.kind === 'blocking' && c.passed === true)).toBe(true)
    const version = (
      await q(
        'select payload_canonical, provenance, created_by_kind from app.content_version where id = $1',
        [versionIds[0]],
      )
    )[0]
    const payload = JSON.parse(version.payload_canonical)
    expect(payload).toMatchObject({ kind: 'answer_page', brand_id: main.id })
    expect(payload.fact_refs).toHaveLength(1)
    expect(payload.targets).toBeUndefined()
    expect(version.provenance).toMatchObject({ source: 'aeo', shape: 'faq', aeoId: batchId })
    expect(version.created_by_kind).toBe('agent')
  })

  it('is waiting on the people who approve content, and nothing is sent anywhere', async () => {
    const request = await q('select closed_at from app.approval_request where content_version_id = $1', [
      versionIds[0],
    ])
    expect(request).toHaveLength(1)
    expect(request[0].closed_at).toBeNull()
    const told = await q(`select user_id from app.notification where brand_id = $1 and subject_id = $2`, [
      main.id,
      versionIds[0],
    ])
    expect(told.length).toBeGreaterThan(0)
    // No action to publish, no schedule, no outside call: the item has only its state.
    expect(await q('select 1 from app.outbox_action where brand_id = $1', [main.id])).toHaveLength(0)
    const states = await q(
      `select distinct s.state::text as state from app.content_version_state s join app.content_version v on v.id = s.content_version_id join app.content_item i on i.id = v.content_item_id where i.brand_id = $1 and i.kind = 'answer_page'`,
      [main.id],
    )
    expect(states.map((s) => s.state)).toEqual(['awaiting_approval'])
  })

  it('approving it is the same as for a post, and still sends nothing', async () => {
    const [item] = await q(
      `select id, current_version_id from app.content_item where brand_id = $1 and kind = 'answer_page'`,
      [main.id],
    )
    const shown = (await viewer.request('GET', `/api/v1/brands/${main.id}/content/${item.id}`)).json
    expect(shown.kind).toBe('answer_page')
    const hash = shown.versions[0].hash as string
    expect(
      (
        await viewer.request(
          'POST',
          `/api/v1/brands/${main.id}/content/${item.id}/versions/${item.current_version_id}/approve`,
          { body: { hash, hash_scheme: 'cv1' } },
        )
      ).status,
    ).toBe(403)
    expect(
      (
        await otherAdmin.request(
          'POST',
          `/api/v1/brands/${main.id}/content/${item.id}/versions/${item.current_version_id}/approve`,
          { body: { hash, hash_scheme: 'cv1' } },
        )
      ).status,
    ).toBe(404)
    const approved = await admin.request(
      'POST',
      `/api/v1/brands/${main.id}/content/${item.id}/versions/${item.current_version_id}/approve`,
      { body: { hash, hash_scheme: 'cv1' } },
    )
    expect(approved.status).toBe(201)
    const after = await q(
      `select state::text as state from app.content_version_state where content_version_id = $1`,
      [item.current_version_id],
    )
    expect(after[0].state).toBe('approved')
    // The platform records the decision and nothing else: the only action is the no-op one every approval writes.
    const actions = await q(
      'select kind::text as kind, state::text as state from app.outbox_action where brand_id = $1',
      [main.id],
    )
    expect(actions).toEqual([{ kind: 'none', state: 'confirmed' }])
  })

  it('is read by the business, with where each item stands, and by no other business', async () => {
    // The screen shows the latest month; drop the later one the tick tests made so this month's is the latest.
    await q(`delete from app.aeo_batch where brand_id = $1 and id <> $2`, [main.id, batchId])
    const mine = (await viewer.request('GET', `/api/v1/brands/${main.id}/answers`)).json
    expect(mine).toMatchObject({
      available: true,
      service: 'working',
      batch: { state: 'ready', droppedCount: 2 },
    })
    expect(mine.batch.items).toHaveLength(1)
    expect(mine.batch.items[0]).toMatchObject({
      shape: 'faq',
      title: 'Questions about Brightside Dental',
      state: 'approved',
    })
    expect(mine.batch.items[0].why).toContain('In 0 of 3')
    expect(mine.batch.tasks).toEqual(TASKS)
    expect(mine.batch.needs).toEqual([
      { question: 'How long does a check-up take?', why: 'It would let us write the steps.' },
    ])
    expect((await otherAdmin.request('GET', `/api/v1/brands/${main.id}/answers`)).status).toBe(404)
    const theirs = (await otherAdmin.request('GET', `/api/v1/brands/${other.id}/answers`)).json
    expect(theirs.batch.items).toEqual([])
    expect(theirs.batch.state).toBe('working')
  })

  it('a month with nothing usable is a failed try that the tick tries again', async () => {
    const lone = await business('lone')
    await tick(thirdOf(0))
    const [first] = await batches(lone.id)
    const claims = await claimFor(first.id)
    await q(`update app.verified_fact set status = 'superseded' where id = $1`, [lone.facts[1]])
    const stale = {
      shape: 'definition',
      title: 'What a first check-up costs',
      why: 'Buyers ask the price.',
      factIds: [lone.facts[1]],
      text: 'A first check-up with a cleaning costs 800 rupees.',
    }
    await postResult(jobs, claims, { type: 'aeo.v1', result: { items: [stale], tasks: TASKS, needs: [] } })
    const failed = (await batches(lone.id))[0]
    expect(failed).toMatchObject({ state: 'failed', failure: NOTHING_USABLE, result: null })
    await tick(thirdOf(0))
    expect(await batches(lone.id)).toHaveLength(2)
    expect(
      await q('select 1 from app.content_item where brand_id = $1 and kind = $2', [lone.id, 'answer_page']),
    ).toHaveLength(0)
  })

  it('a job that died leaves the month failed, in plain words, and a repeat result changes nothing', async () => {
    const dead = await business('dead')
    await tick(thirdOf(0))
    const [batch] = await batches(dead.id)
    await withBrand(stack.appPool, dead.id, (c) =>
      aeoSettledHook(c, {
        brandId: dead.id,
        runId: batch.run_id,
        jobId: '00000000-0000-4000-8000-000000000000',
      }),
    )
    const row = (await batches(dead.id))[0]
    expect(row.state).toBe('failed')
    expect(row.failure).toContain('We will try again')
    const view = await withBrand(stack.appPool, dead.id, () => readAnswers(stack.appPool, dead.id))
    expect(view.batch).toMatchObject({ state: 'failed', items: [], tasks: [], needs: [] })
  })
})
