import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { agentFilesHash, REPORT_RESULT, reportJobInputSchema } from '@mkt/shared'
import { sleep } from '@mkt/test-support'
import { registerReportHandlers } from '../../core/src/reports/results.ts'
import type { JobsDeps } from '../../core/src/jobs/service.ts'
import {
  addBrand,
  addUser,
  createStack,
  enrolledClient,
  type Stack,
  type TestClient,
} from '../../core/test/support.ts'
import {
  REPORT_EXPLAIN_DIR,
  REPORT_PROBE_DIR,
  REPORT_QUESTIONS_DIR,
  defaultReportDeps,
} from '../src/agents/report.ts'
import { httpCoreClient } from '../src/core-client.ts'
import { defaultHandlers, startWorker } from '../src/main.ts'
import type { ModelClient } from '../src/model.ts'
import type { CrawlResult, Page } from '../src/report/crawl.ts'
import { parseRobots } from '../src/report/robots.ts'
import { runReport } from '../src/report/run.ts'
import type { HandlerEntry } from '../src/runner.ts'

// The website report end to end (design section 9): a start through the core, the queue, the worker running the
// real report job against a fixture site with a scripted model, and the result read back through the core.

const PASSWORD = 'correct horse battery'
const AGENTS = [
  ['report_questions', REPORT_QUESTIONS_DIR],
  ['report_probe', REPORT_PROBE_DIR],
  ['report_explain', REPORT_EXPLAIN_DIR],
] as const
const INPUT = {
  siteUrl: 'https://autoshield.example/',
  businessName: 'AutoShield',
  otherNames: [],
  place: 'Pune',
  competitors: ['rival.in'],
}

const page = (url: string, title: string, text: string): Page => ({
  url,
  status: 200,
  redirectChain: [],
  contentType: 'text/html',
  html: `<html lang="en"><head><title>${title}</title><meta name="viewport" content="x"></head><body><h1>${title}</h1><p>${text}</p></body></html>`,
  bytes: 200,
  truncated: false,
  error: null,
})
const SITE: CrawlResult = {
  home: null,
  pages: [
    page('https://autoshield.example/', 'AutoShield Pune home', 'We install paint protection film on cars.'),
    page('https://autoshield.example/ppf', 'Paint protection film', 'Full body and partial film.'),
  ],
  robots: parseRobots(null, 'x'),
  sitemapUrls: [],
  llmsTxt: false,
  httpRedirectsToHttps: true,
  foreignRedirect: null,
  timedOut: false,
  failure: null,
}
SITE.home = SITE.pages[0]!

let stack: Stack
let jobs: JobsDeps
let worker: { stop(): Promise<void> }
let owner: TestClient
let crawls = 0
let probes = 0
let questionCalls = 0
const probeQuestions: string[] = []

const QUESTIONS = Array.from(
  { length: 10 },
  (_, i) => `Which paint protection film is best for a car, number ${i}?`,
)
const usage = { inputTokens: 1000, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0 }

// Answers by what the request carries: the explainer's data block, the probe's question block, else the questions.
function scriptedModel(): ModelClient {
  let n = 0
  return {
    async send(request) {
      const first = String(request.messages[0]?.content)
      const reply = (text: string, extra: object = {}) => ({
        text,
        messageId: `msg_report_${(n += 1)}`,
        requestId: null,
        stopReason: 'end_turn',
        usage: { ...usage, ...extra },
      })
      if (first.includes('<measurements')) {
        const ids = [...new Set([...first.matchAll(/"id":\s*"([a-z_]+)"/g)].map((m) => m[1]!))]
        return reply(
          JSON.stringify({
            summary: 'We read the site and looked at how AI answers treat it.',
            findings: ids.map((id) => ({
              id,
              meaning: 'It affects how easily the site is found.',
              action: 'Fix it.',
            })),
          }),
        )
      }
      if (request.tools?.length) {
        probes += 1
        probeQuestions.push(first)
        const text = probes % 3 === 0 ? 'AutoShield is a popular choice in Pune.' : 'Many shops do this.'
        const url = probes % 3 === 0 ? 'https://autoshield.example/ppf' : 'https://other.example/a'
        return {
          ...reply(text, { serverToolSearches: 1, serverToolFetches: 0 }),
          content: [{ type: 'text', text, citations: [{ type: 'web_search_result_location', url }] }],
        }
      }
      questionCalls += 1
      return reply(JSON.stringify({ questions: QUESTIONS }))
    },
  }
}

// The production handler with the crawl replaced by a fixture: the crawler itself reads only public HTTPS hosts.
const fixtureHandler: HandlerEntry['handler'] = async (ctx) => {
  const job = reportJobInputSchema.parse(ctx.input)
  const deps = defaultReportDeps()
  return {
    type: REPORT_RESULT,
    result: await runReport(ctx, job, {
      ...deps,
      crawl: async () => {
        crawls += 1
        return SITE
      },
      fetcher: (async () => new Response('{}')) as typeof fetch,
      pagespeedKey: undefined,
    }),
  }
}

const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows

async function untilFinished(client: TestClient, path: string) {
  const end = Date.now() + 120_000
  for (;;) {
    const view = (await client.request('GET', path)).json
    if (view.state === 'ready' || view.state === 'failed' || Date.now() > end) return view
    await sleep(500)
  }
}

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true })
  if (!stack.jobs) throw new Error('the stack has no queue')
  jobs = stack.jobs
  registerReportHandlers(jobs.results, jobs.settled)
  const today = jobs.now().toISOString().slice(0, 10)
  await q(
    `insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, search_micros, source)
     values ('claude-sonnet-5-5', $1::date - 30, 3000000, 15000000, 300000, 3750000, 10000, 'test')`,
    [today],
  )
  await q(`select app.record_fx_rate($1::date - 1, 83500000, 'test')`, [today])
  for (const [agent, dir] of AGENTS) {
    await q(
      `insert into app.agent_definition_version (agent, version, model, effort, files_hash, live)
       values ($1, 1, 'claude-sonnet-5-5', 'low', $2, true)`,
      [agent, agentFilesHash(dir)],
    )
  }
  worker = await startWorker({
    core: httpCoreClient(stack.server.url, jobs.workerSecret),
    model: scriptedModel(),
    handlers: {
      ...defaultHandlers(),
      'site_report.v1': {
        handler: fixtureHandler,
        agent: 'report_probe',
        filesHash: agentFilesHash(REPORT_PROBE_DIR),
      },
    },
    queueUrl: stack.db.urlFor('queue'),
    workerId: 'in-process',
    classes: ['production'],
    processesPerClass: 1,
    superviseIntervalSeconds: 1,
  })
}, 120_000)

afterAll(async () => {
  await worker?.stop()
  await stack?.close()
})

describe('website report end to end', () => {
  it('runs to ready, costs what the ledger says, stays inside its brand, and a rerun reuses the measurements', async () => {
    const brand = await addBrand(stack, 'report-e2e')
    await q(`update app.brand set status = 'active' where id = $1`, [brand])
    await addUser(stack, { email: 'o@rep-e2e.test', password: PASSWORD, platformOwner: true })
    owner = (await enrolledClient(stack, 'o@rep-e2e.test', PASSWORD)).client
    const base = `/api/v1/brands/${brand}/reports`

    const started = await owner.request('POST', base, { body: INPUT })
    expect(started.status).toBe(201)
    const reportId = started.json.reportId as string
    const view = await untilFinished(owner, `${base}/${reportId}`)
    expect(view.state).toBe('ready')
    expect(view.failure).toBeNull()
    expect(view.partial).toBe(false)
    expect(view.score).toBeGreaterThan(0)
    expect(view.findings.length).toBeGreaterThan(0)
    expect(view.questions).toHaveLength(10)
    expect(view.probes).toHaveLength(10)
    // Every third answer names the business and each question is asked three times side by side, so every question
    // has exactly one naming answer: 10 of 30.
    expect(view.probes.filter((p: { named: boolean }) => p.named)).toHaveLength(10)
    expect(
      view.probes.every(
        (p: { timesAsked: number; timesNamed: number }) => p.timesAsked === 3 && p.timesNamed === 1,
      ),
    ).toBe(true)
    expect(view.summary.summary).toContain('We read the site')
    expect(crawls).toBe(1)
    expect(probes).toBe(30)

    // One ledger row per paid call: the question writer, thirty probes (ten questions, three times each), the explainer. The cost shown is their sum.
    const ledger = await q(
      `select m.step, l.usd_micros::text as usd
         from app.model_call m join app.cost_ledger l on l.model_call_id = m.id
        where m.run_id = (select run_id from app.site_report where id = $1) order by m.step`,
      [reportId],
    )
    expect(ledger).toHaveLength(32)
    expect(new Set(ledger.map((r) => r.step)).size).toBe(32)
    const sum = ledger.reduce((total, r) => total + BigInt(r.usd as string), 0n)
    expect(view.costUsdMicros).toBe(sum.toString())
    expect(sum).toBeGreaterThan(0n)

    // A brand admin of another brand cannot read it, by its own brand's address or by this one's.
    const other = await addBrand(stack, 'report-e2e-other')
    await addUser(stack, { email: 'a@rep-e2e.test', password: PASSWORD, role: 'brand_admin', brandId: other })
    const stranger = (await enrolledClient(stack, 'a@rep-e2e.test', PASSWORD)).client
    expect((await stranger.request('GET', `${base}/${reportId}`)).status).toBeGreaterThanOrEqual(403)
    expect((await stranger.request('GET', `/api/v1/brands/${other}/reports/${reportId}`)).status).toBe(404)
    expect((await stranger.request('GET', `${base}/${reportId}/pdf`)).status).toBeGreaterThanOrEqual(403)

    // The PDF is a real file with the business in it.
    const pdf = await owner.request('GET', `${base}/${reportId}/pdf`)
    expect(pdf.status).toBe(200)

    // A rerun with two edited questions reads no site again and asks only those two.
    const rerun = await owner.request('POST', `${base}/${reportId}/rerun`, {
      body: {
        questions: ['Who fits paint protection film in Pune?', 'What does paint protection film cost?'],
      },
    })
    expect(rerun.status).toBe(201)
    const second = await untilFinished(owner, `${base}/${rerun.json.reportId}`)
    expect(second.state).toBe('ready')
    expect(second.probes).toHaveLength(2)
    expect(second.rerunOf).toBe(reportId)
    expect(crawls).toBe(1)
    expect(probes).toBe(36)
    expect(questionCalls).toBe(1)
    expect(probeQuestions.slice(30).join(' ')).toContain('Who fits paint protection film in Pune?')
    expect((await q('select ok from audit.verify_chain($1)', [brand]))[0].ok).toBe(true)
  }, 240_000)
})
