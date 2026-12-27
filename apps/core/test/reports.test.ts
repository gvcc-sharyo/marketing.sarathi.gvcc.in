import { agentFilesHash } from '@mkt/db'
import type { ReportResult } from '@mkt/shared'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reportStartedReply } from '../../dashboard/src/api/schemas.ts'
import { registerReportHandlers } from '../src/reports/results.ts'
import {
  postResult,
  registerModelCall,
  saveCheckpoint,
  startAttempt,
  type JobsDeps,
} from '../src/jobs/service.ts'
import { verifyAttemptToken, type AttemptClaims } from '../src/jobs/token.ts'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

const PASSWORD = 'correct horse battery'
const dir = (name: string) => fileURLToPath(new URL(`../../../agents/${name}`, import.meta.url))
const AGENTS = ['report_questions', 'report_probe', 'report_explain']
const INPUT = {
  siteUrl: 'https://aztek.example/',
  businessName: 'Aztek',
  otherNames: [],
  competitors: ['rival.in'],
}

let stack: Stack
let jobs: JobsDeps
let owner: TestClient
let admin: TestClient
let viewer: TestClient
let otherAdmin: TestClient
let brandA: string
let brandB: string
let n = 0
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const base = (b: string) => `/api/v1/brands/${b}/reports`

async function freshBrand(): Promise<string> {
  const id = await addBrand(stack, `report-${(n += 1)}`)
  await q(`update app.brand set status = 'active' where id = $1`, [id])
  return id
}

// Marks any report left running as failed, so the next test can start one.
const clearRunning = () =>
  q(`update app.site_report set state = 'failed', finished_at = now() where state in ('queued', 'running')`)

async function claimFor(runId: string): Promise<AttemptClaims> {
  const job = (await q(`select job_id from app.job_input where run_id = $1`, [runId]))[0].job_id as string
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
const runOf = async (reportId: string) =>
  (await q('select run_id from app.site_report where id = $1', [reportId]))[0].run_id as string

const result = (over: Partial<ReportResult> = {}): ReportResult => ({
  measurements: null,
  findings: [],
  score: 62,
  questions: ['Which film is best?'],
  probes: [],
  engines: [],
  summary: { summary: 'Done.', findings: [] },
  partial: false,
  partialReasons: [],
  failure: null,
  ...over,
})

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true })
  if (!stack.jobs) throw new Error('withQueue')
  jobs = stack.jobs
  registerReportHandlers(jobs.results, jobs.settled)
  brandA = await freshBrand()
  brandB = await freshBrand()
  await addUser(stack, { email: 'owner@rep.test', password: PASSWORD, platformOwner: true })
  await addUser(stack, { email: 'admin@rep.test', password: PASSWORD, role: 'brand_admin', brandId: brandA })
  await addUser(stack, { email: 'viewer@rep.test', password: PASSWORD, role: 'viewer', brandId: brandA })
  await addUser(stack, { email: 'other@rep.test', password: PASSWORD, role: 'brand_admin', brandId: brandB })
  owner = (await enrolledClient(stack, 'owner@rep.test', PASSWORD)).client
  admin = (await enrolledClient(stack, 'admin@rep.test', PASSWORD)).client
  viewer = (await enrolledClient(stack, 'viewer@rep.test', PASSWORD)).client
  otherAdmin = (await enrolledClient(stack, 'other@rep.test', PASSWORD)).client
  for (const agent of AGENTS) {
    await q(
      `insert into app.agent_definition_version (agent, version, model, effort, files_hash, live)
       values ($1, 1, 'claude-sonnet-5-5', 'low', $2, true)`,
      [agent, agentFilesHash(dir(agent))],
    )
  }
  const today = jobs.now().toISOString().slice(0, 10)
  await q(
    `insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, search_micros, source)
     values ('claude-sonnet-5-5', $1::date - 30, 4000000, 20000000, 200000, 5000000, 10000, 'test')`,
    [today],
  )
  await q(`select app.record_fx_rate($1::date - 2, 83500000, 'test')`, [today])
}, 120_000)
afterAll(async () => stack?.close())

describe('starting a report', () => {
  it('the owner starts one: a queued row, one job pinned to the probe agent, the ceiling and the price in its input', async () => {
    await clearRunning()
    const res = await owner.request('POST', base(brandA), { body: INPUT })
    expect(res.status).toBe(201)
    const row = (
      await q('select state, run_id, site_url from app.site_report where id = $1', [res.json.reportId])
    )[0]
    expect(row.state).toBe('queued')
    const jobsOfRun = await q('select agent, input, class from app.job_input where run_id = $1', [row.run_id])
    expect(jobsOfRun).toHaveLength(1)
    expect(jobsOfRun[0].agent).toBe('report_probe')
    expect(jobsOfRun[0].input.reportId).toBe(res.json.reportId)
    expect(jobsOfRun[0].input.ceilingUsdMicros).toBe('1000000')
    expect(jobsOfRun[0].input.prices['claude-sonnet-5-5']).toEqual({
      inputMicros: '4000000',
      outputMicros: '20000000',
      searchMicros: '10000',
    })
    expect(jobsOfRun[0].input.reuse).toBeNull()
  })

  it('a second start while one runs is 409 report_running', async () => {
    const again = await owner.request('POST', base(brandA), { body: INPUT })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('report_running')
  })

  it('two starts at once make one report', async () => {
    await clearRunning()
    const [a, b] = await Promise.all([
      owner.request('POST', base(brandA), { body: INPUT }),
      owner.request('POST', base(brandA), { body: INPUT }),
    ])
    expect([a.status, b.status].sort()).toEqual([201, 409])
  })

  it('a viewer and a brand admin cannot start, and the body is checked', async () => {
    await clearRunning()
    expect((await viewer.request('POST', base(brandA), { body: INPUT })).status).toBe(403)
    expect((await admin.request('POST', base(brandA), { body: INPUT })).status).toBe(403)
    const bad = await owner.request('POST', base(brandA), { body: { ...INPUT, siteUrl: 'aztek.example' } })
    expect(bad.status).toBe(400)
  })

  it('a stopped brand gets 409 brand_stopped and no job', async () => {
    await clearRunning()
    const stopped = await freshBrand()
    const ownerId = (await q(`select user_id from app.platform_owner limit 1`))[0].user_id as string
    await q(`insert into app.kill_switch (brand_id, scope, active, set_by) values ($1, 'brand', true, $2)`, [
      stopped,
      ownerId,
    ])
    const res = await owner.request('POST', base(stopped), { body: INPUT })
    expect(res.status).toBe(409)
    expect(res.json.error.code).toBe('brand_stopped')
    expect(await q('select 1 from app.job_input where brand_id = $1', [stopped])).toHaveLength(0)
  })

  it('refuses while every search service the customer bought is paused, and starts once one is working', async () => {
    await clearRunning()
    const b = await freshBrand()
    await q(
      `insert into app.brand_service (brand_id, service_key, state) values
         ($1, 'seo', 'paused'), ($1, 'geo', 'paused'), ($1, 'meta', 'working')`,
      [b],
    )
    const refused = await owner.request('POST', base(b), { body: INPUT })
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('services_paused')
    expect(await q('select 1 from app.site_report where brand_id = $1', [b])).toHaveLength(0)
    await q(`update app.brand_service set state = 'working' where brand_id = $1 and service_key = 'geo'`, [b])
    expect((await owner.request('POST', base(b), { body: INPUT })).status).toBe(201)
  })

  it('a paused Meta service or no search service at all does not stop a report', async () => {
    await clearRunning()
    const b = await freshBrand()
    await q(`insert into app.brand_service (brand_id, service_key, state) values ($1, 'meta', 'paused')`, [b])
    expect((await owner.request('POST', base(b), { body: INPUT })).status).toBe(201)
  })

  it('with one report agent unreleased the start is 503 agent_unavailable and leaves nothing', async () => {
    await clearRunning()
    await q(`update app.agent_definition_version set live = false where agent = 'report_explain'`)
    const before = (await q('select count(*)::int as c from app.site_report'))[0].c
    const res = await owner.request('POST', base(brandA), { body: INPUT })
    await q(`update app.agent_definition_version set live = true where agent = 'report_explain'`)
    expect(res.status).toBe(503)
    expect(res.json.error.code).toBe('agent_unavailable')
    expect((await q('select count(*)::int as c from app.site_report'))[0].c).toBe(before)
  })

  it('asks for Gemini beside Claude with its own ceiling, and starts without a Gemini price', async () => {
    await clearRunning()
    const brand = await freshBrand()
    const res = await owner.request('POST', base(brand), { body: INPUT })
    expect(res.status).toBe(201)
    const input = (
      await q('select input from app.job_input where run_id = $1', [await runOf(res.json.reportId)])
    )[0].input
    expect(input.gemini).toEqual({ model: 'gemini-3.5-flash-lite', ceilingUsdMicros: '1250000' })
    expect(Object.keys(input.prices)).toEqual(['claude-sonnet-5-5'])
    // With a price recorded (by the owner, as for Claude) it travels in the job like Claude's.
    const today = jobs.now().toISOString().slice(0, 10)
    await q(
      `insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, search_micros, source)
       values ('gemini-3.5-flash-lite', $1::date - 30, 300000, 2500000, 0, 0, 14000, 'test')`,
      [today],
    )
    await clearRunning()
    const again = await owner.request('POST', base(brand), { body: INPUT })
    const priced = (
      await q('select input from app.job_input where run_id = $1', [await runOf(again.json.reportId)])
    )[0].input
    expect(priced.prices['gemini-3.5-flash-lite']).toEqual({
      inputMicros: '300000',
      outputMicros: '2500000',
      searchMicros: '14000',
    })
    await clearRunning()
  })
})

describe('reading reports', () => {
  let reportId: string
  beforeAll(async () => {
    await clearRunning()
    reportId = (await owner.request('POST', base(brandA), { body: INPUT })).json.reportId
  })

  it('the brand admin and the viewer read it; another brand gets 404', async () => {
    expect((await admin.request('GET', `${base(brandA)}/${reportId}`)).status).toBe(200)
    expect((await viewer.request('GET', `${base(brandA)}/${reportId}`)).status).toBe(200)
    expect((await otherAdmin.request('GET', `${base(brandA)}/${reportId}`)).status).toBe(404)
    expect((await otherAdmin.request('GET', base(brandA))).status).toBe(404)
    // The same report id under another brand is not found either.
    expect((await owner.request('GET', `${base(brandB)}/${reportId}`)).status).toBe(404)
  })

  it('progress with the right attempt is stored and shown; a wrong token or another job is refused', async () => {
    const runId = await runOf(reportId)
    const job = (await q(`select job_id from app.job_input where run_id = $1`, [runId]))[0].job_id as string
    await q(`update pgboss.job set state = 'active', started_on = now() where id = $1`, [job])
    const started = await startAttempt(jobs, job, 'w1')
    if (started.finished || 'outcome' in started) throw new Error('unexpected')
    const send = (token: string, body: unknown, jobId = job) =>
      fetch(`${stack.server.url}/api/v1/worker/jobs/${jobId}/progress`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Worker ${jobs.workerSecret}`,
          'x-attempt-token': token,
        },
        body: JSON.stringify(body),
      })
    const good = await send(started.token, { reportId, stage: 'ask', done: 3, of: 10 })
    expect(good.status).toBe(204)
    const view = (await owner.request('GET', `${base(brandA)}/${reportId}`)).json
    expect(view.state).toBe('running')
    expect(view.progress).toEqual({ stage: 'ask', done: 3, of: 10 })
    expect(
      (await send('not-a-token', { reportId, stage: 'ask', done: 4, of: 10 })).status,
    ).toBeGreaterThanOrEqual(400)
    expect((await send(started.token, { reportId, stage: 'dance', done: 1, of: 2 })).status).toBe(400)
    // A report that is not this job's is left alone.
    const otherReport = (await q(`select id from app.site_report where id <> $1 limit 1`, [reportId]))[0]?.id
    if (otherReport) {
      await send(started.token, { reportId: otherReport, stage: 'write', done: 1, of: 1 })
      expect(
        (await q('select progress from app.site_report where id = $1', [otherReport]))[0].progress,
      ).not.toEqual({
        stage: 'write',
        done: 1,
        of: 1,
      })
    }
  })
})

describe('applying the worker result', () => {
  it('a ready result is stored and shown, partial included; the owner sees the cost and the brand admin does not', async () => {
    await clearRunning()
    const startedReply = await owner.request('POST', base(brandA), { body: INPUT })
    // The dashboard parses this reply with its own schema.
    const reportId = reportStartedReply.parse(startedReply.json).reportId
    const claims = await claimFor(await runOf(reportId))
    // One model call with two searches goes to the ledger: 1000 in, 500 out, 2 searches = 14000 + 20000.
    const reg = await registerModelCall(jobs, claims, {
      step: 'probe-0',
      requestHash: 'h',
      model: 'claude-sonnet-5-5',
    })
    if (reg.outcome !== 'send') throw new Error('unexpected')
    await saveCheckpoint(jobs, claims, {
      callId: reg.callId,
      step: 'probe-0',
      output: { text: 'x' },
      model: 'claude-sonnet-5-5',
      providerMessageId: 'm',
      providerRequestId: null,
      usage: {
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        serverToolSearches: 2,
        serverToolFetches: 0,
      },
    })
    const posted = await postResult(jobs, claims, {
      type: 'site_report.v1',
      result: result({
        partial: true,
        partialReasons: ['The cost limit was reached after 3 of 10 questions.'],
      }),
    })
    expect(posted.status).toBe('applied')
    const asOwner = await owner.request('GET', `${base(brandA)}/${reportId}`)
    expect(asOwner.json).toMatchObject({ state: 'ready', score: 62, partial: true })
    expect(asOwner.json.partialReasons).toEqual(['The cost limit was reached after 3 of 10 questions.'])
    expect(asOwner.json.costUsdMicros).toBe('34000')
    const asAdmin = await admin.request('GET', `${base(brandA)}/${reportId}`)
    expect(asAdmin.status).toBe(200)
    expect('costUsdMicros' in asAdmin.json).toBe(false)
    const list = await admin.request('GET', base(brandA))
    expect(list.json.reports[0]).toMatchObject({ id: reportId, state: 'ready', score: 62, partial: true })
  })

  it("Gemini's answers and spend: stored apart, shown to the platform owner only, costed in the same ledger", async () => {
    await clearRunning()
    const brand = await freshBrand()
    await addUser(stack, {
      email: 'gem-admin@rep.test',
      password: PASSWORD,
      role: 'brand_admin',
      brandId: brand,
    })
    const brandAdmin = (await enrolledClient(stack, 'gem-admin@rep.test', PASSWORD)).client
    const today = jobs.now().toISOString().slice(0, 10)
    await q(
      `insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, search_micros, source)
       values ('gemini-3.5-flash-lite', $1::date - 30, 300000, 2500000, 0, 0, 14000, 'test')
       on conflict do nothing`,
      [today],
    )
    const probe = (named: boolean, timesNamed: number) => ({
      question: 'Which film is best?',
      answer: named ? 'Aztek is a good choice.' : 'An answer.',
      sources: [],
      named,
      namedSentence: named ? 'Aztek is a good choice.' : null,
      cited: false,
      otherDomains: [],
      competitorsNamed: [],
      notMeasured: false,
      timesAsked: 3,
      timesNamed,
      timesCited: 0,
    })
    const gemini = (timesNamed: number) => ({
      engine: 'gemini' as const,
      model: 'gemini-3.5-flash-lite',
      status: 'ok' as const,
      note: null,
      probes: [probe(timesNamed > 0, timesNamed)],
    })
    const mk = async (claudeNamed: number, geminiNamed: number, withCall = false) => {
      const id = (await owner.request('POST', base(brand), { body: INPUT })).json.reportId as string
      const claims = await claimFor(await runOf(id))
      if (withCall) {
        // One Gemini answer: 1000 in, 200 out, 2 searches = 300 + 500 + 28000 micro-USD, in the same ledger.
        const reg = await registerModelCall(jobs, claims, {
          step: 'gemini-0-0',
          requestHash: 'g',
          model: 'gemini-3.5-flash-lite',
        })
        if (reg.outcome !== 'send') throw new Error('unexpected')
        await saveCheckpoint(jobs, claims, {
          callId: reg.callId,
          step: 'gemini-0-0',
          output: JSON.stringify({ text: 'x', content: [], stopReason: 'end_turn' }),
          model: 'gemini-3.5-flash-lite',
          providerMessageId: 'resp-1',
          providerRequestId: null,
          usage: {
            inputTokens: 1000,
            outputTokens: 200,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            serverToolSearches: 2,
            serverToolFetches: 0,
          },
        })
      }
      await postResult(jobs, claims, {
        type: 'site_report.v1',
        result: result({ probes: [probe(claudeNamed > 0, claudeNamed)], engines: [gemini(geminiNamed)] }),
      })
      return id
    }
    await mk(1, 0)
    const second = await mk(1, 3, true)
    const asOwner = (await owner.request('GET', `${base(brand)}/${second}`)).json
    expect(asOwner.engines).toEqual([gemini(3)])
    expect(asOwner.probes[0].timesNamed).toBe(1)
    expect(asOwner.costUsdMicros).toBe('28800')
    // Month on month, each engine on its own answers.
    expect(asOwner.comparison).toMatchObject({
      aiNamedBefore: 1,
      aiNamedAfter: 1,
      askedBefore: 3,
      askedAfter: 3,
    })
    expect(asOwner.comparison.engines).toEqual([
      {
        engine: 'gemini',
        aiNamedChange: 'too_few',
        aiNamedBefore: 0,
        aiNamedAfter: 3,
        citedBefore: 0,
        citedAfter: 0,
        askedBefore: 3,
        askedAfter: 3,
      },
    ])
    const ledger = await q(
      `select c.model, l.usd_micros::text as usd from app.cost_ledger l join app.model_call c on c.id = l.model_call_id
        where l.brand_id = $1`,
      [brand],
    )
    expect(ledger).toEqual([{ model: 'gemini-3.5-flash-lite', usd: '28800' }])
    // A customer sees neither the Gemini answers nor the Gemini comparison.
    const asAdmin = (await brandAdmin.request('GET', `${base(brand)}/${second}`)).json
    expect('engines' in asAdmin).toBe(false)
    expect('engines' in asAdmin.comparison).toBe(false)
    expect(asAdmin.comparison).toMatchObject({ aiNamedBefore: 1, aiNamedAfter: 1 })
    expect(JSON.stringify(asAdmin)).not.toMatch(/gemini/i)
    // The stored row keeps them apart from Claude's answers.
    const row = (await q('select probes, engines from app.site_report where id = $1', [second]))[0]
    expect(row.probes).toHaveLength(1)
    expect(row.engines[0].engine).toBe('gemini')
  })

  it('a result from an older worker, without engines, is stored with none', async () => {
    await clearRunning()
    const reportId = (await owner.request('POST', base(brandA), { body: INPUT })).json.reportId as string
    const claims = await claimFor(await runOf(reportId))
    const older: Record<string, unknown> = { ...result() }
    delete older.engines
    await postResult(jobs, claims, { type: 'site_report.v1', result: older })
    expect((await q('select engines from app.site_report where id = $1', [reportId]))[0].engines).toEqual([])
    expect((await owner.request('GET', `${base(brandA)}/${reportId}`)).json.engines).toEqual([])
  })

  it('a failure result makes the report failed with the plain reason', async () => {
    await clearRunning()
    const reportId = (await owner.request('POST', base(brandA), { body: INPUT })).json.reportId as string
    const claims = await claimFor(await runOf(reportId))
    await postResult(jobs, claims, {
      type: 'site_report.v1',
      result: result({
        score: null,
        summary: null,
        failure: { stage: 'measure', code: 'not_english', message: 'This version reads English sites only.' },
      }),
    })
    const view = (await owner.request('GET', `${base(brandA)}/${reportId}`)).json
    expect(view.state).toBe('failed')
    expect(view.failure.message).toBe('This version reads English sites only.')
  })

  it('a result that does not fit the shape is refused and the report stays running', async () => {
    await clearRunning()
    const reportId = (await owner.request('POST', base(brandA), { body: INPUT })).json.reportId as string
    const claims = await claimFor(await runOf(reportId))
    await expect(
      postResult(jobs, claims, { type: 'site_report.v1', result: { nonsense: true } }),
    ).rejects.toMatchObject({ status: 422 })
    expect((await q('select state from app.site_report where id = $1', [reportId]))[0].state).toBe('queued')
  })

  it('a ready report never changes', async () => {
    const ready = (await q(`select id from app.site_report where state = 'ready' limit 1`))[0].id as string
    await expect(q(`update app.site_report set score = 1 where id = $1`, [ready])).rejects.toMatchObject({
      code: '55000',
    })
  })

  it('the score change is measured against the report before it', async () => {
    const brand = await freshBrand()
    const mk = async (score: number) => {
      const id = (await owner.request('POST', base(brand), { body: INPUT })).json.reportId as string
      const claims = await claimFor(await runOf(id))
      await postResult(jobs, claims, { type: 'site_report.v1', result: result({ score }) })
      return id
    }
    const first = await mk(50)
    const second = await mk(64)
    expect((await owner.request('GET', `${base(brand)}/${first}`)).json.scoreChange).toBeNull()
    expect((await owner.request('GET', `${base(brand)}/${second}`)).json.scoreChange).toBe(14)
    const list = (await owner.request('GET', base(brand))).json.reports
    expect(list.map((r: { score: number }) => r.score)).toEqual([64, 50])
    expect(list[0].scoreChange).toBe(14)
  })

  it('the view compares a ready report with the ready one before it, in code, and the first has none', async () => {
    const brand = await freshBrand()
    const finding = (id: string) => ({
      id,
      severity: 'high' as const,
      title: `Problem ${id}`,
      evidence: { urls: [], value: null },
    })
    const probe = (named: boolean) => ({
      question: 'Which film is best?',
      answer: 'An answer.',
      sources: [],
      named,
      namedSentence: null,
      cited: false,
      otherDomains: [],
      competitorsNamed: [],
      notMeasured: false,
    })
    const mk = async (over: Partial<ReportResult>) => {
      const id = (await owner.request('POST', base(brand), { body: INPUT })).json.reportId as string
      const claims = await claimFor(await runOf(id))
      await postResult(jobs, claims, { type: 'site_report.v1', result: result(over) })
      return id
    }
    const first = await mk({
      score: 40,
      findings: [finding('a_one'), finding('b_two')],
      probes: [probe(false)],
    })
    const second = await mk({
      score: 55,
      findings: [finding('b_two'), finding('c_three')],
      probes: [probe(true)],
    })
    const one = (await owner.request('GET', `${base(brand)}/${first}`)).json
    expect(one.comparison).toBeNull()
    expect(one.source).toBe('owner')
    const view = (await owner.request('GET', `${base(brand)}/${second}`)).json
    expect(view.comparison).toMatchObject({
      previousReportId: first,
      scoreChange: 15,
      aiNamedBefore: 0,
      aiNamedAfter: 1,
      askedBefore: 1,
      askedAfter: 1,
      sameQuestions: true,
    })
    expect(view.comparison.fixed.map((f: { id: string }) => f.id)).toEqual(['a_one'])
    expect(view.comparison.newlyBroken.map((f: { id: string }) => f.id)).toEqual(['c_three'])
    expect(view.comparison.stillOpen.map((f: { id: string }) => f.id)).toEqual(['b_two'])
  })
})

describe('a job that dies before it posts', () => {
  it('the report becomes failed, in plain words, and a new one can start', async () => {
    await clearRunning()
    const brand = await freshBrand()
    const reportId = (await owner.request('POST', base(brand), { body: INPUT })).json.reportId as string
    const runId = await runOf(reportId)
    const jobId = (await q('select job_id from app.job_input where run_id = $1', [runId]))[0].job_id as string
    await q(`update pgboss.job set state = 'failed' where id = $1`, [jobId])
    const { markDead } = await import('../src/jobs/dead.ts')
    await markDead(jobs, jobId)
    const view = (await owner.request('GET', `${base(brand)}/${reportId}`)).json
    expect(view.state).toBe('failed')
    expect(view.failure.code).toBe('internal')
    expect((await owner.request('POST', base(brand), { body: INPUT })).status).toBe(201)
  })
})

describe('asking again', () => {
  it('reuses the stored reading: the new row has rerun_of and the job carries reuse and the questions', async () => {
    await clearRunning()
    const brand = await freshBrand()
    const first = (await owner.request('POST', base(brand), { body: INPUT })).json.reportId as string
    const claims = await claimFor(await runOf(first))
    const measurements = {
      measuredAt: '2026-12-16T10:00:00.000Z',
      host: 'aztek.example',
      pagesRead: 0,
      pages: [],
      robots: { present: false, blocksSite: false, blocksAiCrawlers: [] },
      sitemap: { present: false, urls: 0 },
      llmsTxt: false,
      https: { redirects: true },
      foreignRedirect: null,
      duplicateTitleUrls: [],
      brokenLinks: [],
      speed: { mobile: null },
    }
    await postResult(jobs, claims, {
      type: 'site_report.v1',
      result: result({ measurements }),
    })
    const again = await owner.request('POST', `${base(brand)}/${first}/rerun`, {
      body: { questions: ['What film suits a black car?', 'How long does film last?'] },
    })
    expect(again.status).toBe(201)
    const row = (
      await q('select rerun_of, run_id from app.site_report where id = $1', [again.json.reportId])
    )[0]
    expect(row.rerun_of).toBe(first)
    const job = (await q('select input from app.job_input where run_id = $1', [row.run_id]))[0].input
    expect(job.questions).toEqual(['What film suits a black car?', 'How long does film last?'])
    expect(job.reuse.score).toBe(62)
    expect(job.reuse.measurements.host).toBe('aztek.example')
  })

  it('a 16 question list is 400 and starts nothing', async () => {
    await clearRunning()
    const brand = await freshBrand()
    const first = (await owner.request('POST', base(brand), { body: INPUT })).json.reportId as string
    await postResult(jobs, await claimFor(await runOf(first)), { type: 'site_report.v1', result: result() })
    const before = (await q('select count(*)::int as c from app.site_report where brand_id = $1', [brand]))[0]
      .c
    const questions = Array.from({ length: 16 }, (_, i) => `Question number ${i}?`)
    const res = await owner.request('POST', `${base(brand)}/${first}/rerun`, { body: { questions } })
    expect(res.status).toBe(400)
    expect(
      (await q('select count(*)::int as c from app.site_report where brand_id = $1', [brand]))[0].c,
    ).toBe(before)
  })

  it('a report that has not finished cannot be asked again', async () => {
    await clearRunning()
    const brand = await freshBrand()
    const first = (await owner.request('POST', base(brand), { body: INPUT })).json.reportId as string
    await q(`update app.site_report set state = 'failed', finished_at = now() where id = $1`, [first])
    const res = await owner.request('POST', `${base(brand)}/${first}/rerun`, {
      body: { questions: ['A question?'] },
    })
    expect(res.status).toBe(409)
    expect(res.json.error.code).toBe('report_not_ready')
  })
})
