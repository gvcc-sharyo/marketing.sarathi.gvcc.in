import {
  answerCounts,
  checkExplanation,
  collectMeasuredNumbers,
  detectMention,
  evaluateRules,
  explainOutputSchema,
  healthScore,
  isMostlyEnglish,
  MIN_READABLE_TEXT,
  PROBE_REPEATS,
  reportResultSchema,
  templateExplanation,
  withFixedWords,
  type EngineResult,
  type ExplainOutput,
  type Finding,
  type LoadedAgent,
  type ProbeResult,
  type ReportFailure,
  type ReportJobInput,
  type ReportResult,
  type SiteMeasurements,
  type SpeedMeasurement,
} from '@mkt/shared'
import {
  buildExplainRequest,
  buildProbeRequest,
  buildQuestionsRequest,
  citedAddresses,
  questionsReplySchema,
} from '../agents/report-requests.ts'
import { ModelRefusedError, ModelStopped, type ModelRequest } from '../model.ts'
import { attemptTimeoutMs, modelTurns } from '../model-turns.ts'
import { JobStopped, JobWaiting, type JobContext } from '../runner.ts'
import { CostGuard } from './budget.ts'
import type { CrawlResult } from './crawl.ts'
import { measureSite } from './measure.ts'
import { fetchSpeedMiddle, SPEED_TIMEOUT_MS } from './speed.ts'

export const CRAWL_DEADLINE_MS = 120_000
// The crawl and the probes together may take this long; the explanation after them is not counted.
export const RUN_DEADLINE_MS = 180_000
// Google Search has no per-request cap. The Gemini cost guard assumes one answer may run this many searches (the
// probe is told to search at most twice); what it spends is counted from the searches each reply reports.
export const GEMINI_WORST_SEARCHES = 4
// While Google's speed check is still running at the end, the job looks for a cancel or a hold this often.
export const SPEED_STOP_CHECK_MS = 5_000

export interface ReportAgents {
  questions: LoadedAgent
  probe: LoadedAgent
  explain: LoadedAgent
}

export interface ReportDeps {
  crawl(siteUrl: string, options: { maxPages: number; deadlineMs: number }): Promise<CrawlResult>
  fetcher: typeof fetch
  // Google PageSpeed's key (PAGESPEED_API_KEY). Optional: without it the speed check is tried once without a key.
  pagespeedKey: string | undefined
  clock(): number
  agents: ReportAgents
  // True when the worker has a Gemini key (GEMINI_API_KEY). Absent or false: Gemini is not asked and the report
  // says it is not set up.
  geminiReady?: boolean
  // How often a cancel or a hold is looked for while the speed check is still running at the end. Tests shorten it.
  speedStopCheckMs?: number
  // The wait between speed tests; tests set it to nothing.
  speedGapMs?: number
}

const failure = (
  stage: ReportFailure['stage'],
  code: ReportFailure['code'],
  message: string,
): ReportResult => ({
  measurements: null,
  findings: [],
  score: null,
  questions: [],
  probes: [],
  engines: [],
  summary: null,
  partial: false,
  partialReasons: [],
  failure: { stage, code, message },
})

const hasSearchError = (content: unknown[]): boolean =>
  content.some((entry) => {
    if (entry === null || typeof entry !== 'object') return false
    const block = entry as { type?: unknown; content?: unknown }
    if (block.type !== 'web_search_tool_result') return false
    const inner = block.content as { type?: unknown } | null
    return (
      inner !== null &&
      !Array.isArray(inner) &&
      typeof inner === 'object' &&
      inner.type === 'web_search_tool_result_error'
    )
  })

// One report, start to finish. A site that cannot be read, or is not English, is a result with `failure` (never a
// thrown error, so the queue does not retry it). A cost ceiling or time that runs out is a partial result.
const ABOUT_ADDRESS = 'about:business-details'
// Less visible text than this across the pages read (a title and little else) is too little to write questions from.
const MIN_SITE_TEXT = MIN_READABLE_TEXT

// What is known about the business apart from its site: its names, the place and its confirmed facts. Null when
// there is nothing beyond the bare name, which is too little to ask questions from.
function businessDetails(job: ReportJobInput): string | null {
  const { businessName, otherNames, place } = job.input
  const facts = job.facts ?? []
  if (facts.length === 0 && otherNames.length === 0 && !place) return null
  const lines = [`Business name: ${businessName}`]
  if (otherNames.length > 0) lines.push(`Also known as: ${otherNames.join(', ')}`)
  if (place) lines.push(`Works in: ${place}`)
  for (const fact of facts) lines.push(`Fact: ${fact}`)
  return lines.join('\n').slice(0, 4000)
}

export async function runReport(
  ctx: JobContext,
  job: ReportJobInput,
  deps: ReportDeps,
): Promise<ReportResult> {
  // Ends Google's speed check, which runs beside the questions, whenever the report ends first (a cancel, a hold, a
  // site that could not be read, an error).
  const speedStop = new AbortController()
  try {
    return await reportSteps(ctx, job, deps, speedStop.signal)
  } finally {
    speedStop.abort()
  }
}

async function reportSteps(
  ctx: JobContext,
  job: ReportJobInput,
  deps: ReportDeps,
  speedSignal: AbortSignal,
): Promise<ReportResult> {
  const startedAt = deps.clock()
  const reasons: string[] = []
  const { agents } = deps
  const prices = Object.fromEntries(
    Object.entries(job.prices).map(([model, p]) => [
      model,
      {
        inputMicros: BigInt(p.inputMicros),
        outputMicros: BigInt(p.outputMicros),
        searchMicros: BigInt(p.searchMicros),
      },
    ]),
  )
  const guard = new CostGuard(BigInt(job.ceilingUsdMicros), prices)
  const say = async (
    stage: 'read' | 'measure' | 'ask' | 'write',
    done: number,
    of: number,
  ): Promise<void> => {
    await ctx.checkStop()
    try {
      await ctx.progress?.({ reportId: job.reportId, stage, done, of })
    } catch (error) {
      if (error instanceof JobStopped) throw error
      // Progress is a courtesy: a report is not lost because the screen could not be told.
    }
  }

  // 1. Read and measure the site, or reuse a stored reading (a re-run). Google's speed check of the main page starts
  // once the site is read and runs beside the questions (it takes up to a minute and a half); the findings and the
  // score are worked out when it is back, before the explanation.
  let measurements: SiteMeasurements
  let findings: Finding[] = []
  let score: number | null = null
  let speed: Promise<SpeedMeasurement> | null = null
  if (job.reuse) {
    ;({ measurements, findings, score } = job.reuse)
  } else {
    await say('read', 0, 1)
    const crawl = await deps.crawl(job.input.siteUrl, { maxPages: 25, deadlineMs: CRAWL_DEADLINE_MS })
    if (crawl.failure) return failure('read', crawl.failure.code, crawl.failure.message)
    if (crawl.timedOut) reasons.push('Reading the site ran out of time, so only some pages were measured.')
    await say('measure', 0, 1)
    const host = new URL(crawl.home?.url ?? job.input.siteUrl).hostname.replace(/^www\./, '')
    measurements = measureSite(crawl, host, new Date(deps.clock()).toISOString(), { mobile: null })
    const readable = measurements.pages.filter((p) => p.status === 200)
    if (readable.length > 0 && !isMostlyEnglish(readable.map((p) => ({ lang: p.lang, text: p.textSample }))))
      return failure('measure', 'not_english', 'This version reads English sites only.')
    // A site with no readable page (a redirect to another website, an empty answer) gets no score and no findings.
    if (readable.length === 0) {
      const away = crawl.foreignRedirect
      return failure(
        'read',
        'unreachable',
        away
          ? `This address sends visitors to ${away.slice(0, 200)}. Check that address instead.`
          : 'We could not read any page of this website.',
      )
    }
    // fetchSpeed gives a status rather than throwing; the catch makes sure speed data never stops a report.
    speed = fetchSpeedMiddle(crawl.home?.url ?? job.input.siteUrl, deps.pagespeedKey, deps.fetcher, {
      signal: speedSignal,
      timeoutMs: speedTimeoutMs(ctx),
      stopBy: ctx.deadline.getTime() - 60_000,
      ...(deps.speedGapMs === undefined ? {} : { gapMs: deps.speedGapMs }),
    }).catch((): SpeedMeasurement => ({
      mobile: null,
      status: 'unavailable',
      note: "Google's speed check could not be used this time.",
    }))
  }

  const names = [job.input.businessName, ...job.input.otherNames]
  const stopped = (e: unknown): e is ModelStopped => e instanceof ModelStopped
  const answerOf = (answer: string, sources: string[]): Answer => ({
    answer,
    sources,
    mention: detectMention({
      answer,
      sources,
      names,
      domain: measurements.host,
      competitors: job.input.competitors,
    }),
  })
  // One Gemini answer. Its spend is counted against Gemini's own ceiling. A stop is passed on; any other error is
  // returned, so it ends Gemini's part and never the report.
  const askGemini = async (step: string, request: ModelRequest, spent: CostGuard): Promise<GeminiOutcome> => {
    try {
      const reply = await ctx.modelStep(step, {
        ...request,
        timeoutMs: attemptTimeoutMs(ctx, request.timeoutMs),
      })
      spent.record(request.model, reply.usage ?? emptyUsage)
      return answerOf(reply.text, citedAddresses(reply.content ?? []))
    } catch (error) {
      if (error instanceof JobStopped || error instanceof JobWaiting) throw error
      if (stopped(error)) return error.stopReason === 'time_budget' ? 'timeout' : null
      return { error }
    }
  }

  // 2. The questions: the owner's list (a re-run), or written from the site's own text.
  let questions: string[] = job.questions ?? []
  if (!job.questions) {
    await say('ask', 0, 10)
    const pages = measurements.pages
      .filter((p) => p.status === 200 && p.textSample.trim() !== '')
      .slice(0, 8)
      .map((p) => ({ url: p.url, text: p.textSample }))
    // A site that draws itself with JavaScript shows a crawler an empty page (at most a title). The questions are then
    // written from what we were told about the business, given to the writer as data beside whatever text there is.
    if (pages.reduce((n, p) => n + p.text.length, 0) < MIN_SITE_TEXT) {
      const about = businessDetails(job)
      if (about) pages.unshift({ url: ABOUT_ADDRESS, text: about })
    }
    if (pages.length === 0) {
      reasons.push(
        'No page could be read and nothing else was known about the business, so no questions were asked of an AI assistant.',
      )
    } else {
      const request = buildQuestionsRequest(agents.questions, { pages, place: job.input.place ?? null })
      if (!guard.canAfford(request)) {
        reasons.push('The cost limit was reached before the questions were written.')
      } else {
        try {
          const step = await ctx.modelStep('questions', request)
          guard.record(request.model, step.usage ?? emptyUsage)
          if (step.stopReason !== undefined && step.stopReason !== 'end_turn')
            throw new ModelStopped(step.stopReason)
          const parsed = questionsReplySchema.safeParse(JSON.parse(step.text))
          const raw = parsed.success ? parsed.data.questions : []
          const seen = new Set<string>()
          questions = raw
            .map((q) => q.trim().slice(0, 200))
            .filter((q) => {
              const key = q.toLowerCase()
              if (seen.has(key)) return false
              seen.add(key)
              // A question never names the business, whatever the model wrote (a check by code as well as the prompt).
              return !detectMention({
                answer: q,
                sources: [],
                names,
                domain: measurements.host,
                competitors: [],
              }).named
            })
            .slice(0, 12)
          if (questions.length < 3) {
            questions = []
            reasons.push('Questions for an AI assistant could not be written for this site.')
          }
        } catch (error) {
          if (!stopped(error) && !(error instanceof SyntaxError)) throw error
          reasons.push('Questions for an AI assistant could not be written for this site.')
        }
      }
    }
  }

  // 3. Each question is put to the assistant PROBE_REPEATS times (answers vary from run to run, so one answer says
  // little): web search only, the repeats of a question side by side, a hard ceiling on cost and time. The counts
  // of the answers are kept on the question's row.
  //
  // Gemini, when the core asks for it, gets the same questions the same number of times, alongside Claude's, with a
  // cost ceiling of its own. Its answers are kept apart (never added to Claude's) and nothing it does can stop the
  // report: an error, a missing key or price, or its ceiling only ends Gemini's part, with its status saying why.
  const probes: ProbeResult[] = []
  const gemini: (Omit<EngineResult, 'engine'> & { guard: CostGuard | null }) | null = job.gemini
    ? { model: job.gemini.model, status: 'ok', note: null, probes: [], guard: null }
    : null
  if (gemini) {
    if (!deps.geminiReady) gemini.status = 'not_set_up'
    else if (!prices[gemini.model]) {
      gemini.status = 'unavailable'
      gemini.note = 'The price of the Gemini model is not recorded, so Gemini was not asked.'
    } else gemini.guard = new CostGuard(BigInt(job.gemini!.ceilingUsdMicros), prices)
  }
  for (const [index, question] of questions.entries()) {
    await say('ask', index, questions.length)
    if (deps.clock() - startedAt > RUN_DEADLINE_MS) {
      reasons.push(`Time ran out after ${probes.length} of ${questions.length} questions.`)
      break
    }
    const request = buildProbeRequest(agents.probe, { question })
    // The room for every repeat is checked before any of them starts.
    if (!guard.canAffordAll(request, PROBE_REPEATS)) {
      reasons.push(`The cost limit was reached after ${probes.length} of ${questions.length} questions.`)
      break
    }
    let geminiRequest: ModelRequest | null = null
    const geminiGuard = gemini?.guard ?? null
    if (gemini && geminiGuard && gemini.status === 'ok') {
      geminiRequest = {
        ...request,
        model: gemini.model,
        tools: [{ type: 'google_search', maxUses: GEMINI_WORST_SEARCHES }],
      }
      delete geminiRequest.effort
      if (!geminiGuard.canAffordAll(geminiRequest, PROBE_REPEATS)) {
        gemini.status = 'cost_limit'
        gemini.note = `The Gemini cost limit was reached after ${gemini.probes.length} of ${questions.length} questions.`
        geminiRequest = null
      }
    }
    const [settled, geminiSettled] = await Promise.all([
      Promise.allSettled(
        Array.from({ length: PROBE_REPEATS }, async (_, repeat): Promise<Answer | 'timeout' | null> => {
          try {
            const turn = await modelTurns(ctx, `probe-${index}-${repeat}`, request, {
              searches: 2,
              fetches: 0,
            })
            guard.record(request.model, turn.usage)
            if (hasSearchError(turn.content)) return null
            return answerOf(turn.text, citedAddresses(turn.content))
          } catch (error) {
            if (!stopped(error)) throw error
            return error.stopReason === 'time_budget' ? 'timeout' : null
          }
        }),
      ),
      geminiRequest && geminiGuard
        ? Promise.allSettled(
            Array.from({ length: PROBE_REPEATS }, (_, repeat) =>
              askGemini(`gemini-${index}-${repeat}`, geminiRequest!, geminiGuard),
            ),
          )
        : Promise.resolve(null),
    ])
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failed) throw failed.reason
    // Only a stop (a cancel or a hold) gets out of a Gemini answer.
    const geminiStopped = geminiSettled?.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (geminiStopped) throw geminiStopped.reason
    if (gemini && geminiSettled) {
      const outcomes = geminiSettled.map((r) => (r as PromiseFulfilledResult<GeminiOutcome>).value)
      const answers = outcomes.filter(isAnswer)
      const trouble = outcomes.find(
        (o): o is { error: unknown } => o !== null && typeof o === 'object' && 'error' in o,
      )
      if (answers.length > 0) gemini.probes.push(probeOf(question, answers))
      else if (!trouble && !outcomes.includes('timeout')) gemini.probes.push(notMeasuredProbe(question))
      if (trouble) {
        gemini.status = 'unavailable'
        gemini.note = `${geminiTrouble(trouble.error)} Gemini was not asked again after ${gemini.probes.length} of ${questions.length} questions.`
      }
    }
    const outcomes = settled.map((r) => (r as PromiseFulfilledResult<Answer | 'timeout' | null>).value)
    const answers = outcomes.filter(isAnswer)
    const timedOut = outcomes.includes('timeout')
    if (answers.length === 0) {
      if (timedOut) {
        reasons.push(`Time ran out after ${probes.length} of ${questions.length} questions.`)
        break
      }
      probes.push(notMeasuredProbe(question))
      continue
    }
    probes.push(probeOf(question, answers))
    if (timedOut) {
      reasons.push(`Time ran out after ${probes.length} of ${questions.length} questions.`)
      break
    }
  }
  if (questions.length > 0 && probes.every((p) => p.notMeasured))
    reasons.push('The AI assistant could not be asked, so AI visibility is not measured.')

  if (speed) {
    measurements = {
      ...measurements,
      speed: await waitForSpeed(ctx, speed, deps.speedStopCheckMs ?? SPEED_STOP_CHECK_MS),
    }
    findings = evaluateRules(measurements)
    score = healthScore(findings, measurements.pagesRead)
  }

  // 4. The explanation: the model writes it, code checks it, and fixed text is the fallback.
  await say('write', 0, 1)
  const counts = answerCounts(probes)
  const measured = collectMeasuredNumbers({
    score,
    pagesRead: measurements.pagesRead,
    findings,
    named: counts.named,
    cited: counts.cited,
    asked: counts.asked,
  })
  let summary: ExplainOutput | null = null
  const base = buildExplainRequest(agents.explain, {
    measuredAt: measurements.measuredAt,
    score,
    pagesRead: measurements.pagesRead,
    findings,
    probeSummary: { named: counts.named, cited: counts.cited, asked: counts.asked },
  })
  let problems: string[] = []
  for (const attempt of [1, 2]) {
    const request: ModelRequest =
      attempt === 1
        ? base
        : {
            ...base,
            messages: [
              ...base.messages,
              {
                role: 'user',
                content: `Your earlier reply was refused: ${problems.slice(0, 5).join('; ')}. Write it again, using only the numbers in the measurements and none of the forbidden words.`,
              },
            ],
          }
    if (!guard.canAfford(request)) break
    try {
      await ctx.checkStop()
      const step = await ctx.modelStep(`explain-${attempt}`, request)
      guard.record(request.model, step.usage ?? emptyUsage)
      if (step.stopReason !== undefined && step.stopReason !== 'end_turn')
        throw new ModelStopped(step.stopReason)
      const parsed = explainOutputSchema.safeParse(JSON.parse(step.text))
      if (!parsed.success) {
        problems = ['the reply was not in the required shape']
        continue
      }
      problems = checkExplanation(parsed.data, findings, measured)
      if (problems.length === 0) {
        summary = parsed.data
        break
      }
    } catch (error) {
      if (!stopped(error) && !(error instanceof SyntaxError)) throw error
      problems = ['the reply could not be read']
    }
  }
  if (summary === null) {
    summary = templateExplanation(findings)
    if (problems.length === 0) reasons.push('The plain-words explanation uses standard text (cost limit).')
  }
  summary = withFixedWords(summary)

  const result: ReportResult = {
    measurements,
    findings,
    score,
    questions,
    probes,
    engines: gemini
      ? [
          {
            engine: 'gemini',
            model: gemini.model,
            status: gemini.status,
            note: gemini.note,
            probes: gemini.probes,
          },
        ]
      : [],
    summary,
    partial: reasons.length > 0,
    partialReasons: reasons,
    failure: null,
  }
  // The core refuses a result of the wrong shape and the queue would try the whole job again, paying again. Check it
  // here: a result that cannot be stored is a plain failure, not a retry.
  if (!reportResultSchema.safeParse(result).success)
    return failure('write', 'internal', 'The report could not be put together. Try again.')
  return result
}

// The speed check may not outlast the attempt: it ends with a margin before the attempt's deadline.
function speedTimeoutMs(ctx: JobContext): number {
  return Math.max(1_000, Math.min(SPEED_TIMEOUT_MS, ctx.deadline.getTime() - Date.now() - 60_000))
}

// The speed check never fails (it gives a status instead), but waiting for it must still notice a cancel or a hold.
async function waitForSpeed(
  ctx: JobContext,
  pending: Promise<SpeedMeasurement>,
  everyMs: number,
): Promise<SpeedMeasurement> {
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), everyMs)
    })
    const done = await Promise.race([pending, tick])
    clearTimeout(timer)
    if (done !== null) return done
    await ctx.checkStop()
  }
}

const emptyUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }

type Answer = {
  answer: string
  sources: string[]
  mention: ReturnType<typeof detectMention>
}
type GeminiOutcome = Answer | 'timeout' | null | { error: unknown }
const isAnswer = (o: unknown): o is Answer =>
  o !== null && typeof o === 'object' && 'mention' in o && 'answer' in o

function notMeasuredProbe(question: string): ProbeResult {
  return {
    question,
    answer: '',
    sources: [],
    named: false,
    namedSentence: null,
    cited: false,
    otherDomains: [],
    competitorsNamed: [],
    notMeasured: true,
  }
}

// The row of one question from its measured answers. The answer shown is the first that named the business, else
// the first answer.
function probeOf(question: string, answers: Answer[]): ProbeResult {
  const shown = answers.find((a) => a.mention.named) ?? answers[0]!
  const union = (pick: (a: Answer) => string[], max: number) =>
    [...new Set(answers.flatMap(pick))].slice(0, max)
  return {
    question,
    answer: shown.answer.slice(0, 8000),
    sources: shown.sources.filter((u) => u.length <= 2000).slice(0, 40),
    named: answers.some((a) => a.mention.named),
    namedSentence: shown.mention.namedSentence === null ? null : shown.mention.namedSentence.slice(0, 1000),
    cited: answers.some((a) => a.mention.cited),
    otherDomains: union((a) => a.mention.otherDomains, 40),
    competitorsNamed: union((a) => a.mention.competitorsNamed, 10),
    notMeasured: false,
    timesAsked: answers.length,
    timesNamed: answers.filter((a) => a.mention.named).length,
    timesCited: answers.filter((a) => a.mention.cited).length,
  }
}

// What went wrong with Gemini, in plain words for the platform owner.
function geminiTrouble(error: unknown): string {
  if (error instanceof ModelRefusedError) {
    if (error.status === 429) return 'Google said too many requests (the daily Gemini limit may be reached).'
    if (error.status === 401 || error.status === 403) return 'Google refused the Gemini key.'
    return `Google refused the Gemini request (error ${error.status}).`
  }
  return 'Gemini did not answer in a way that could be read.'
}
