import { describe, expect, it } from 'vitest'
import {
  answerCounts,
  loadAgentDefinition,
  reportResultSchema,
  templateExplanation,
  type ReportJobInput,
  type ReportProgress,
} from '@mkt/shared'
import { ModelRefusedError, ModelStopped, type ModelRequest } from '../src/model.ts'
import { JobStopped, type JobContext, type ModelStepResult } from '../src/runner.ts'
import type { CrawlResult, Page } from '../src/report/crawl.ts'
import { parseRobots } from '../src/report/robots.ts'
import { runReport, type ReportDeps } from '../src/report/run.ts'
import { NO_DOCUMENTS, NO_QUESTIONS } from './no-documents.ts'

const dir = (n: string) => new URL(`../../../agents/${n}/`, import.meta.url).pathname
const agents = {
  questions: loadAgentDefinition(dir('report_questions')),
  probe: loadAgentDefinition(dir('report_probe')),
  explain: loadAgentDefinition(dir('report_explain')),
}

const page = (url: string, title: string, text: string, lang = 'en'): Page => ({
  url,
  status: 200,
  redirectChain: [],
  contentType: 'text/html',
  html: `<html lang="${lang}"><head><title>${title}</title><meta name="viewport" content="x"></head><body><h1>${title}</h1><p>${text}</p></body></html>`,
  bytes: 200,
  truncated: false,
  error: null,
})
const crawlOf = (pages: Page[], over: Partial<CrawlResult> = {}): CrawlResult => ({
  home: pages[0] ?? null,
  pages,
  robots: parseRobots(null, 'x'),
  sitemapUrls: [],
  llmsTxt: false,
  httpRedirectsToHttps: true,
  foreignRedirect: null,
  timedOut: false,
  failure: null,
  ...over,
})
const HEALTHY = crawlOf([
  page(
    'https://autoshield.example/',
    'AutoShield Pune home',
    'We install paint protection film on cars in Pune.',
  ),
  page('https://autoshield.example/ppf', 'Paint protection film', 'Full body and partial film.'),
])

const PRICE = { inputMicros: '3000000', outputMicros: '15000000', searchMicros: '10000' }
const model = 'claude-sonnet-5-5'
const JOB = (over: Partial<ReportJobInput> = {}): ReportJobInput => ({
  reportId: '11111111-1111-4111-8111-111111111111',
  input: {
    siteUrl: 'https://autoshield.example',
    businessName: 'AutoShield',
    otherNames: [],
    place: 'Pune',
    competitors: ['rival.in'],
  },
  reuse: null,
  questions: null,
  ceilingUsdMicros: '1000000',
  prices: { [model]: PRICE },
  ...over,
})

const usage = (inputTokens = 1000, outputTokens = 300, serverToolSearches = 0) => ({
  inputTokens,
  outputTokens,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  serverToolSearches,
  serverToolFetches: 0,
})
const done = (text: string, content: unknown[] = [], u = usage()): ModelStepResult => ({
  text,
  stopReason: 'end_turn',
  content,
  usage: u,
})
const QUESTIONS = Array.from(
  { length: 10 },
  (_, i) => `Which paint protection film is best for a car, number ${i}?`,
)
const questionsReply = (qs = QUESTIONS) => done(JSON.stringify({ questions: qs }))
const probeReply = (text: string, urls: string[] = []) =>
  done(
    text,
    [{ type: 'text', text, citations: urls.map((url) => ({ type: 'web_search_result_location', url })) }],
    usage(1000, 300, 1),
  )
// The finding ids the explainer was handed, read from its request.
const idsIn = (request: ModelRequest): string[] => [
  ...new Set([...String(request.messages[0]?.content).matchAll(/"id":\s*"([a-z_]+)"/g)].map((m) => m[1]!)),
]
const GOOD_EXPLAIN = (ids: string[]) =>
  done(
    JSON.stringify({
      summary: 'We read the site and looked at how AI answers treat it.',
      findings: ids.map((id) => ({
        id,
        meaning: 'It affects how easily the site is found.',
        action: 'Fix it.',
      })),
    }),
  )

type Script = (step: string, request: ModelRequest) => ModelStepResult | Promise<ModelStepResult>
function harness(
  script: Script,
  over: {
    crawl?: CrawlResult
    clock?: () => number
    stopAt?: number
    geminiReady?: boolean
    fetcher?: typeof fetch
    pagespeedKey?: string
  } = {},
) {
  const steps: string[] = []
  const progress: ReportProgress[] = []
  let crawls = 0
  let stops = 0
  const ctx: JobContext = {
    jobId: 'j',
    jobClass: 'production',
    input: {},
    deadline: new Date(Date.now() + 3_600_000),
    async modelStep(step, request) {
      steps.push(step)
      return script(step, request)
    },
    async checkStop() {
      stops += 1
      if (over.stopAt !== undefined && stops >= over.stopAt) throw new JobStopped('cancelled')
    },
    async progress(update) {
      progress.push({ stage: update.stage as ReportProgress['stage'], done: update.done, of: update.of })
    },
    ...NO_DOCUMENTS,
    ...NO_QUESTIONS,
  }
  const deps: ReportDeps = {
    crawl: async () => {
      crawls += 1
      return over.crawl ?? HEALTHY
    },
    fetcher: over.fetcher ?? ((async () => new Response('{}')) as typeof fetch),
    pagespeedKey: over.pagespeedKey,
    speedStopCheckMs: 20,
    speedGapMs: 0,
    clock: over.clock ?? (() => Date.parse('2026-12-16T10:00:00Z')),
    agents,
    ...(over.geminiReady === undefined ? {} : { geminiReady: over.geminiReady }),
  }
  return { ctx, deps, steps, progress, crawls: () => crawls }
}

const standard: Script = (step, request) => {
  if (step === 'questions') return questionsReply()
  if (step.startsWith('probe-')) {
    const n = Number(/^probe-(\d+)-/.exec(step)?.[1])
    return n < 3
      ? probeReply('AutoShield is a popular choice in Pune.', [
          'https://autoshield.example/ppf',
          'https://other.com/a',
        ])
      : probeReply('Many shops do this.', ['https://other.com/b'])
  }
  return GOOD_EXPLAIN(idsIn(request))
}

describe('runReport', () => {
  it('reads, measures, asks ten questions and explains: a complete report', async () => {
    const h = harness(standard)
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(reportResultSchema.safeParse(result).success).toBe(true)
    expect(result.failure).toBeNull()
    expect(result.partial).toBe(false)
    expect(result.probes).toHaveLength(10)
    expect(result.probes.filter((p) => p.named)).toHaveLength(3)
    expect(result.probes.filter((p) => p.cited)).toHaveLength(3)
    expect(result.probes[0]?.otherDomains).toEqual(['other.com'])
    expect(result.score).toBeGreaterThan(0)
    expect(result.findings.map((f) => f.id)).toContain('no_sitemap')
    expect(h.steps.filter((s) => s === 'questions')).toHaveLength(1)
    expect(h.progress.map((p) => p.stage)).toEqual(
      expect.arrayContaining(['read', 'measure', 'ask', 'write']),
    )
  })

  it('stops asking when the cost ceiling would be passed and says so (a partial report)', async () => {
    const h = harness(standard)
    const result = await runReport(h.ctx, JOB({ ceilingUsdMicros: '600000' }), h.deps)
    expect(result.probes.length).toBeLessThan(10)
    expect(result.probes.length).toBeGreaterThan(0)
    expect(result.partial).toBe(true)
    expect(result.partialReasons.join(' ')).toMatch(/cost limit was reached after \d+ of 10/)
    expect(result.failure).toBeNull()
  })

  it('stops asking when the 3 minutes are spent', async () => {
    let t = Date.parse('2026-12-16T10:00:00Z')
    const h = harness(standard, { clock: () => (t += 70_000) })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.partial).toBe(true)
    expect(result.partialReasons.join(' ')).toMatch(/Time ran out after \d+ of 10/)
    expect(result.probes.length).toBeLessThan(10)
  })

  it('marks one question not measured when its search fails, and keeps the rest', async () => {
    const h = harness((step, request) => {
      if (step.startsWith('probe-2-')) throw new ModelStopped('refusal')
      return standard(step, request)
    })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.probes).toHaveLength(10)
    expect(result.probes[2]?.notMeasured).toBe(true)
    expect(result.probes.filter((p) => p.notMeasured)).toHaveLength(1)
    expect(result.partial).toBe(false)
  })

  it('asks every question three times and counts answers: 3 questions name the business in all 3 answers (9 of 30)', async () => {
    const h = harness(standard)
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(h.steps.filter((s) => s.startsWith('probe-'))).toHaveLength(30)
    expect(result.probes.every((p) => p.timesAsked === 3)).toBe(true)
    expect(result.probes.slice(0, 3).map((p) => p.timesNamed)).toEqual([3, 3, 3])
    expect(result.probes[3]?.timesNamed).toBe(0)
    expect(answerCounts(result.probes)).toEqual({ asked: 30, named: 9, cited: 9 })
  })

  it('keeps the answers that worked when one repeat of a question fails', async () => {
    const h = harness((step, request) => {
      if (step.startsWith('probe-1-2')) throw new ModelStopped('refusal')
      return standard(step, request)
    })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.probes[1]).toMatchObject({ notMeasured: false, timesAsked: 2, timesNamed: 2 })
    expect(answerCounts(result.probes).asked).toBe(29)
  })

  it('does not start a question whose three answers could pass the ceiling together', async () => {
    const h = harness(standard)
    const result = await runReport(h.ctx, JOB({ ceilingUsdMicros: '300000' }), h.deps)
    // One answer's worst case fits 300000, three together do not: nothing is asked, and the report says why.
    expect(result.probes).toEqual([])
    expect(result.partialReasons.join(' ')).toMatch(/cost limit was reached after 0 of 10/)
  })

  it('marks a question not measured when the search tool answers with an error', async () => {
    const h = harness((step, request) => {
      if (step.startsWith('probe-0-'))
        return done('x', [
          {
            type: 'web_search_tool_result',
            content: { type: 'web_search_tool_result_error', error_code: 'unavailable' },
          },
        ])
      return standard(step, request)
    })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.probes[0]?.notMeasured).toBe(true)
  })

  it('retries an explanation that invents a number, then uses the second', async () => {
    let calls = 0
    const h = harness((step, request) => {
      if (step.startsWith('explain')) {
        calls += 1
        return calls === 1
          ? done(JSON.stringify({ summary: 'You got 9999 visits.', findings: [] }))
          : GOOD_EXPLAIN(idsIn(request))
      }
      return standard(step, request)
    })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(h.steps.filter((s) => s.startsWith('explain'))).toEqual(['explain-1', 'explain-2'])
    expect(result.summary?.summary).toBe('We read the site and looked at how AI answers treat it.')
  })

  it('uses the fixed text when both explanations fail the check, and the report is still complete', async () => {
    const h = harness((step, request) =>
      step.startsWith('explain')
        ? done(JSON.stringify({ summary: 'You will rank first.', findings: [] }))
        : standard(step, request),
    )
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.partial).toBe(false)
    expect(result.summary).toEqual(templateExplanation(result.findings))
  })

  it('drops questions that name the business and keeps the rest', async () => {
    const mixed = [
      ...Array.from({ length: 6 }, (_, i) => `Where can I get film for my car, number ${i}?`),
      'Is AutoShield any good?',
      'What does autoshield charge?',
      'Reviews of AutoShield Pune?',
      'Best car film shop near me?',
    ]
    const h = harness((step, request) =>
      step === 'questions' ? questionsReply(mixed) : standard(step, request),
    )
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.questions).toHaveLength(7)
    expect(result.questions.every((q) => !/autoshield/i.test(q))).toBe(true)
  })

  it('asks nothing and says why when too few usable questions come back', async () => {
    const h = harness((step, request) =>
      step === 'questions'
        ? questionsReply(Array.from({ length: 8 }, () => 'Is AutoShield good?'))
        : standard(step, request),
    )
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.probes).toEqual([])
    expect(result.partial).toBe(true)
    expect(result.partialReasons.join(' ')).toMatch(/could not be written/)
    expect(result.failure).toBeNull()
  })

  it('a re-run reuses the stored reading: no crawl, no question writer, identical findings and score', async () => {
    const first = await runReport(harness(standard).ctx, JOB(), harness(standard).deps)
    const h = harness(standard)
    const again = await runReport(
      h.ctx,
      JOB({
        reuse: { measurements: first.measurements!, findings: first.findings, score: first.score },
        questions: ['What film suits a black car?', 'How long does film last?'],
      }),
      h.deps,
    )
    expect(h.crawls()).toBe(0)
    expect(h.steps).not.toContain('questions')
    expect(again.findings).toEqual(first.findings)
    expect(again.score).toBe(first.score)
    expect(again.questions).toEqual(['What film suits a black car?', 'How long does film last?'])
    expect(again.probes).toHaveLength(2)
  })

  it('a site that cannot be read is a failure result, not an exception, and no model is called', async () => {
    const h = harness(standard, {
      crawl: crawlOf([], { failure: { code: 'unreachable', message: 'We could not reach that website.' } }),
    })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.failure).toEqual({
      stage: 'read',
      code: 'unreachable',
      message: 'We could not reach that website.',
    })
    expect(h.steps).toEqual([])
  })

  it('a site that is not English fails with the plain reason before any model call', async () => {
    const hindi = crawlOf([
      page(
        'https://autoshield.example/',
        'दुकान',
        'हमारी दुकान में आपका स्वागत है। ताज़ा सब्ज़ियाँ और फल।',
        'hi',
      ),
    ])
    const h = harness(standard, { crawl: hindi })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.failure?.code).toBe('not_english')
    expect(result.failure?.message).toBe('This version reads English sites only.')
    expect(h.steps).toEqual([])
  })

  it('stops with JobStopped when the job is cancelled mid run', async () => {
    const h = harness(standard, { stopAt: 4 })
    await expect(runReport(h.ctx, JOB(), h.deps)).rejects.toBeInstanceOf(JobStopped)
  })

  it('does not fail when the screen cannot be told the progress', async () => {
    const h = harness(standard)
    h.ctx.progress = async () => {
      throw new Error('core unreachable')
    }
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.failure).toBeNull()
  })

  it('a home page that redirects to another website is a plain failure, not a scored report', async () => {
    const h = harness(standard, {
      crawl: crawlOf(
        [page('https://autoshield.example/', '', '', 'en')].map((p) => ({ ...p, status: 301, html: '' })),
        {
          foreignRedirect: 'autoshield.com',
        },
      ),
    })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.failure).toMatchObject({ stage: 'read', code: 'unreachable' })
    expect(result.failure?.message).toContain('autoshield.com')
    expect(result.score).toBeNull()
    expect(h.steps).toEqual([])
  })

  it('a site where no page could be read gets no score', async () => {
    const h = harness(standard, {
      crawl: crawlOf([{ ...page('https://autoshield.example/', 'x', 'x'), status: 204, html: '' }]),
    })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.failure?.code).toBe('unreachable')
    expect(result.score).toBeNull()
    expect(result.findings).toEqual([])
  })

  // A site drawn by JavaScript: the HTML a crawler gets is an empty shell with no text at all.
  const SHELL = crawlOf([
    {
      ...page('https://autoshield.example/', '', ''),
      html: '<html lang="en"><head><title>AutoShield</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
    },
  ])
  it('an empty-shell site still gets questions, written from the names, place and facts, and the SEO side is unchanged', async () => {
    const seen: ModelRequest[] = []
    const h = harness(
      (step, request) => {
        if (step === 'questions') seen.push(request)
        return standard(step, request)
      },
      { crawl: SHELL },
    )
    const job = JOB({ facts: ['Places served: Pune, Mumbai.', 'Main products: paint protection film.'] })
    const result = await runReport(
      h.ctx,
      { ...job, input: { ...job.input, otherNames: ['Auto Shield Co'] } },
      h.deps,
    )
    expect(result.failure).toBeNull()
    expect(result.probes).toHaveLength(10)
    expect(result.partial).toBe(false)
    expect(result.partialReasons.join(' ')).not.toContain('No page could be read')
    const sent = String(seen[0]?.messages[0]?.content)
    expect(sent).toContain('Main products: paint protection film.')
    expect(sent).toContain('Also known as: Auto Shield Co')
    expect(sent).toContain('Works in: Pune')
    expect(sent).toMatch(/<page[^>]*>[\s\S]*Business name: AutoShield/)
    // The measurements still say the page had only a title and the score is still worked out from them.
    expect(result.measurements?.pages[0]?.textSample).toBe('AutoShield')
    expect(result.score).not.toBeNull()
  })

  it('an empty-shell site with only the form (names and place) also gets questions', async () => {
    const h = harness(standard, { crawl: SHELL })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.probes).toHaveLength(10)
    expect(result.partial).toBe(false)
  })

  it('an empty-shell site with nothing but the business name is partial and asks nothing', async () => {
    const h = harness(standard, {
      crawl: crawlOf([
        { ...SHELL.pages[0]!, html: SHELL.pages[0]!.html.replace('<title>AutoShield</title>', '') },
      ]),
    })
    const bare = JOB()
    const result = await runReport(h.ctx, { ...bare, input: { ...bare.input, place: undefined } }, h.deps)
    expect(result.probes).toEqual([])
    expect(result.partial).toBe(true)
    expect(result.partialReasons.join(' ')).toContain('No page could be read')
    expect(h.steps).not.toContain('questions')
  })

  it('a very long AI sentence still gives a result the core accepts', async () => {
    const long = `AutoShield ${'is a good choice '.repeat(300)}in Pune.`
    const h = harness((step, request) =>
      step.startsWith('probe-') ? probeReply(long, ['https://other.com/b']) : standard(step, request),
    )
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(reportResultSchema.safeParse(result).success).toBe(true)
    expect(result.probes[0]?.namedSentence?.length).toBeLessThanOrEqual(1000)
  })

  it('a result that would not fit the core is a plain failure, never a thrown error', async () => {
    const h = harness(standard, {
      crawl: crawlOf([
        page('https://autoshield.example/', 'AutoShield', 'We install film in Pune.', 'en'),
        page(`https://autoshield.example/${'p'.repeat(3000)}`, 'Long', 'A page with an absurd address.'),
      ]),
    })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(reportResultSchema.safeParse(result).success).toBe(true)
  })
})

const GEMINI = 'gemini-3.5-flash-lite'
const GEMINI_PRICE = { inputMicros: '300000', outputMicros: '2500000', searchMicros: '14000' }
const WITH_GEMINI = (over: Partial<ReportJobInput> = {}): ReportJobInput =>
  JOB({
    prices: { [model]: PRICE, [GEMINI]: GEMINI_PRICE },
    gemini: { model: GEMINI, ceilingUsdMicros: '1250000' },
    ...over,
  })
// A Gemini answer as the adapter gives it: one text block whose citations are the grounding sources.
const geminiReply = (text: string, urls: string[] = []) =>
  done(
    text,
    [
      { type: 'text', text, citations: urls.map((url) => ({ type: 'gemini_grounding', url })) },
      { type: 'gemini_search', queries: ['q1'] },
    ],
    usage(900, 200, 1),
  )
// Gemini names the business in its first answer to every question only: 10 of 30.
const withGemini: Script = (step, request) => {
  if (step.startsWith('gemini-')) {
    expect(request.model).toBe(GEMINI)
    return step.endsWith('-0')
      ? geminiReply('AutoShield is often recommended.', ['https://autoshield.example/'])
      : geminiReply('Several shops in Pune fit film.', ['https://rival.in/'])
  }
  return standard(step, request)
}
const geminiSteps = (steps: string[]) => steps.filter((s) => s.startsWith('gemini-'))

describe('runReport with Gemini as a second engine', () => {
  it("asks Gemini the same questions three times each and keeps its answers apart from Claude's", async () => {
    const seen: ModelRequest[] = []
    const h = harness(
      (step, request) => {
        if (step.startsWith('gemini-')) seen.push(request)
        return withGemini(step, request)
      },
      { geminiReady: true },
    )
    const result = await runReport(h.ctx, WITH_GEMINI(), h.deps)
    expect(reportResultSchema.safeParse(result).success).toBe(true)
    expect(geminiSteps(h.steps)).toHaveLength(30)
    // Claude's counts are exactly what they are without Gemini.
    expect(answerCounts(result.probes)).toEqual({ asked: 30, named: 9, cited: 9 })
    const [engine] = result.engines
    expect(engine).toMatchObject({ engine: 'gemini', model: GEMINI, status: 'ok', note: null })
    expect(engine!.probes.map((p) => p.question)).toEqual(result.questions)
    expect(answerCounts(engine!.probes)).toEqual({ asked: 30, named: 10, cited: 10 })
    expect(engine!.probes[0]).toMatchObject({ competitorsNamed: ['rival.in'], otherDomains: ['rival.in'] })
    // Google Search only, with the probe's own instructions; no Claude effort setting.
    expect(seen[0]!.tools).toEqual([{ type: 'google_search', maxUses: 4 }])
    expect(seen[0]!.system).toBe(agents.probe.system)
    expect('effort' in seen[0]!).toBe(false)
    expect(result.partial).toBe(false)
  })

  it('finishes the report when Gemini fails, marks Gemini unavailable and stops asking it', async () => {
    const h = harness(
      (step, request) => {
        if (step.startsWith('gemini-2-')) throw new ModelRefusedError(429, 'Gemini answered 429.')
        return withGemini(step, request)
      },
      { geminiReady: true },
    )
    const result = await runReport(h.ctx, WITH_GEMINI(), h.deps)
    expect(result.failure).toBeNull()
    expect(result.probes).toHaveLength(10)
    expect(result.partial).toBe(false)
    expect(result.partialReasons.join(' ')).not.toMatch(/Gemini/)
    expect(result.engines[0]).toMatchObject({ status: 'unavailable' })
    expect(result.engines[0]!.note).toBe(
      'Google said too many requests (the daily Gemini limit may be reached). Gemini was not asked again after 2 of 10 questions.',
    )
    expect(result.engines[0]!.probes).toHaveLength(2)
    expect(geminiSteps(h.steps).filter((s) => !/^gemini-[012]-/.test(s))).toEqual([])
  })

  it('finishes the report whatever error Gemini throws', async () => {
    const h = harness(
      (step, request) => {
        if (step.startsWith('gemini-')) throw new Error('the reply could not be read')
        return withGemini(step, request)
      },
      { geminiReady: true },
    )
    const result = await runReport(h.ctx, WITH_GEMINI(), h.deps)
    expect(result.failure).toBeNull()
    expect(result.probes).toHaveLength(10)
    expect(result.engines[0]).toMatchObject({ status: 'unavailable', probes: [] })
    expect(result.engines[0]!.note).toMatch(/^Gemini did not answer in a way that could be read\./)
  })

  it('a Gemini answer that stops early is not measured, and Gemini goes on', async () => {
    const h = harness(
      (step, request) => {
        if (step.startsWith('gemini-1-')) throw new ModelStopped('max_tokens')
        return withGemini(step, request)
      },
      { geminiReady: true },
    )
    const result = await runReport(h.ctx, WITH_GEMINI(), h.deps)
    expect(result.engines[0]!.status).toBe('ok')
    expect(result.engines[0]!.probes[1]?.notMeasured).toBe(true)
    expect(result.engines[0]!.probes).toHaveLength(10)
  })

  it("stops Gemini at its own ceiling (cost_limit) without touching Claude's questions", async () => {
    const h = harness(withGemini, { geminiReady: true })
    const result = await runReport(
      h.ctx,
      WITH_GEMINI({ gemini: { model: GEMINI, ceilingUsdMicros: '400000' } }),
      h.deps,
    )
    expect(result.probes).toHaveLength(10)
    expect(result.partial).toBe(false)
    const engine = result.engines[0]!
    expect(engine.status).toBe('cost_limit')
    expect(engine.probes.length).toBeGreaterThan(0)
    expect(engine.probes.length).toBeLessThan(10)
    expect(engine.note).toBe(
      `The Gemini cost limit was reached after ${engine.probes.length} of 10 questions.`,
    )
  })

  it("does not count Gemini's spend against Claude's ceiling", async () => {
    const alone = harness(standard)
    const before = await runReport(alone.ctx, JOB({ ceilingUsdMicros: '600000' }), alone.deps)
    const h = harness(withGemini, { geminiReady: true })
    const result = await runReport(h.ctx, WITH_GEMINI({ ceilingUsdMicros: '600000' }), h.deps)
    expect(result.probes).toHaveLength(before.probes.length)
  })

  it('with no Gemini key asks nothing of Gemini and says it is not set up', async () => {
    for (const geminiReady of [false, undefined]) {
      const h = harness(withGemini, geminiReady === undefined ? {} : { geminiReady })
      const result = await runReport(h.ctx, WITH_GEMINI(), h.deps)
      expect(geminiSteps(h.steps)).toEqual([])
      expect(result.engines).toEqual([
        { engine: 'gemini', model: GEMINI, status: 'not_set_up', note: null, probes: [] },
      ])
      expect(result.probes).toHaveLength(10)
    }
  })

  it('with no price recorded for the Gemini model asks nothing of it and says why', async () => {
    const h = harness(withGemini, { geminiReady: true })
    const result = await runReport(h.ctx, WITH_GEMINI({ prices: { [model]: PRICE } }), h.deps)
    expect(geminiSteps(h.steps)).toEqual([])
    expect(result.engines[0]).toMatchObject({
      status: 'unavailable',
      note: 'The price of the Gemini model is not recorded, so Gemini was not asked.',
    })
  })

  it('a job from a core that does not ask for Gemini has no engines', async () => {
    const h = harness(withGemini, { geminiReady: true })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(geminiSteps(h.steps)).toEqual([])
    expect(result.engines).toEqual([])
  })

  it('a cancel seen in a Gemini step still stops the job', async () => {
    const h = harness(
      (step, request) => {
        if (step.startsWith('gemini-0-')) throw new JobStopped('cancelled')
        return withGemini(step, request)
      },
      { geminiReady: true },
    )
    await expect(runReport(h.ctx, WITH_GEMINI(), h.deps)).rejects.toBeInstanceOf(JobStopped)
  })

  it('a failed report carries no engines', async () => {
    const h = harness(withGemini, {
      geminiReady: true,
      crawl: crawlOf([], { failure: { code: 'unreachable', message: 'We could not reach that website.' } }),
    })
    const result = await runReport(h.ctx, WITH_GEMINI(), h.deps)
    expect(result.engines).toEqual([])
  })
})

// Google PageSpeed, stood in for: no test calls Google.
const SLOW_SPEED = {
  lighthouseResult: {
    categories: { performance: { score: 0.31 } },
    audits: {
      'largest-contentful-paint': { numericValue: 5234 },
      'cumulative-layout-shift': { numericValue: 0.02 },
      'total-blocking-time': { numericValue: 120 },
    },
  },
}
const speedFetcher = (reply: () => Response | Promise<Response>) => {
  const urls: string[] = []
  const fetcher = (async (input: string | URL | Request) => {
    urls.push(String(input))
    return reply()
  }) as typeof fetch
  return { fetcher, urls }
}
const hanging = () => {
  const seen: { signal: AbortSignal | null } = { signal: null }
  const fetcher = ((_input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      seen.signal = init?.signal ?? null
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    })) as typeof fetch
  return { fetcher, seen }
}

describe('runReport: phone speed', () => {
  it('measures the main page on a phone, adds the speed findings with their fixed words, and scores them', async () => {
    const speed = speedFetcher(() => new Response(JSON.stringify(SLOW_SPEED)))
    const h = harness(standard, { fetcher: speed.fetcher, pagespeedKey: 'k' })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(reportResultSchema.safeParse(result).success).toBe(true)
    expect(speed.urls).toHaveLength(3)
    expect(new URL(speed.urls[0]!).searchParams.get('url')).toBe('https://autoshield.example/')
    expect(result.measurements?.speed).toMatchObject({ mobile: 31, status: 'ok', lcpMs: 5234, field: null })
    const ids = result.findings.map((f) => f.id)
    expect(ids).toContain('speed_slow')
    expect(ids).toContain('speed_main_part_slow')
    expect(ids).not.toContain('speed_page_jumps')
    const slow = result.summary?.findings.find((f) => f.id === 'speed_slow')
    expect(slow?.action).toMatch(/^Ask your web developer/)
    expect(slow?.meaning).not.toBe('It affects how easily the site is found.')
    // The same site without the speed findings scores 12 + 2 more.
    const plain = await runReport(harness(standard).ctx, JOB(), harness(standard).deps)
    expect(plain.score! - result.score!).toBe(14)
  })

  it('uses the middle of three tests, so one low test does not raise a finding', async () => {
    const list = [0.82, 0.96, 0.94]
    let n = 0
    const reply = () => {
      const body = structuredClone(SLOW_SPEED)
      body.lighthouseResult.categories.performance.score = list[n++]!
      body.lighthouseResult.audits = {} as typeof body.lighthouseResult.audits
      return new Response(JSON.stringify(body))
    }
    const h = harness(standard, { fetcher: speedFetcher(reply).fetcher, pagespeedKey: 'k' })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.measurements?.speed.mobile).toBe(94)
    expect(result.findings.some((f) => f.id.startsWith('speed_'))).toBe(false)
  })

  it('a speed check that fails, is refused or is malformed never stops the report or makes it partial', async () => {
    const replies: (() => Response | Promise<Response>)[] = [
      () => Promise.reject(new TypeError('fetch failed')),
      () => new Response('{}', { status: 429 }),
      () => new Response('{}', { status: 403 }),
      () => new Response('not json'),
    ]
    for (const reply of replies) {
      const h = harness(standard, { fetcher: speedFetcher(reply).fetcher })
      const result = await runReport(h.ctx, JOB(), h.deps)
      expect(result.failure).toBeNull()
      expect(result.partial).toBe(false)
      expect(result.probes).toHaveLength(10)
      expect(result.measurements?.speed.mobile).toBeNull()
      expect(['not_set_up', 'unavailable']).toContain(result.measurements?.speed.status)
      expect(result.findings.some((f) => f.id.startsWith('speed_'))).toBe(false)
      expect(reportResultSchema.safeParse(result).success).toBe(true)
    }
  })

  it('without a key, a refusal from Google is not set up', async () => {
    const h = harness(standard, { fetcher: speedFetcher(() => new Response('{}', { status: 429 })).fetcher })
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(result.measurements?.speed).toMatchObject({ mobile: null, status: 'not_set_up' })
  })

  it('runs beside the questions: the AI answers go on while Google is still measuring', async () => {
    let release: (r: Response) => void = () => {}
    const late = new Promise<Response>((resolve) => {
      release = resolve
    })
    let firstProbeSeen = false
    const h = harness(
      (step, request) => {
        if (step.startsWith('probe-') && !firstProbeSeen) {
          firstProbeSeen = true
          // Google answers only once the questions are being asked: a report that waited for it first would hang.
          release(new Response(JSON.stringify(SLOW_SPEED)))
        }
        return standard(step, request)
      },
      { fetcher: speedFetcher(() => late).fetcher, pagespeedKey: 'k' },
    )
    const result = await runReport(h.ctx, JOB(), h.deps)
    expect(firstProbeSeen).toBe(true)
    expect(result.measurements?.speed.mobile).toBe(31)
    expect(result.findings.map((f) => f.id)).toContain('speed_slow')
  })

  it('a cancel while waiting for Google stops the job and ends the speed check', async () => {
    const slow = hanging()
    let stopNow = false
    const h = harness(
      (step, request) => {
        if (step.startsWith('probe-9-')) stopNow = true
        return standard(step, request)
      },
      { fetcher: slow.fetcher },
    )
    const checkStop = h.ctx.checkStop
    h.ctx.checkStop = async (options) => {
      if (stopNow) throw new JobStopped('cancelled')
      return checkStop(options)
    }
    await expect(runReport(h.ctx, JOB(), h.deps)).rejects.toBeInstanceOf(JobStopped)
    expect(slow.seen.signal?.aborted).toBe(true)
  })

  it('a site that cannot be read and a re-run call Google not at all', async () => {
    const speed = speedFetcher(() => new Response(JSON.stringify(SLOW_SPEED)))
    const unreadable = harness(standard, {
      fetcher: speed.fetcher,
      crawl: crawlOf([], { failure: { code: 'unreachable', message: 'We could not reach that website.' } }),
    })
    await runReport(unreadable.ctx, JOB(), unreadable.deps)
    const first = await runReport(harness(standard).ctx, JOB(), harness(standard).deps)
    const again = harness(standard, { fetcher: speed.fetcher })
    const rerun = await runReport(
      again.ctx,
      JOB({ reuse: { measurements: first.measurements!, findings: first.findings, score: first.score } }),
      again.deps,
    )
    expect(speed.urls).toEqual([])
    expect(rerun.measurements?.speed).toEqual(first.measurements?.speed)
  })
})
