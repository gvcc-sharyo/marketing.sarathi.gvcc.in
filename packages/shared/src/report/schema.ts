import { z } from 'zod'

const ADDRESS_MESSAGE = 'That address does not start with https:// or http://'
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/

// What the owner pastes into a competitor box is reduced to a bare domain: "https://www.Example.com:8080/a?x=1#y"
// becomes "example.com". The dashboard keeps a copy (apps/dashboard/src/screens/competitor-domain.ts) so the box
// can be tidied before it is sent; this one is the authority. Anything that is not a domain afterwards is still refused.
export function competitorDomain(input: string): string {
  let s = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
  s = s.split(/[/?#]/, 1)[0] ?? ''
  s = s.slice(s.lastIndexOf('@') + 1)
  s = s.replace(/:\d*$/, '').replace(/\.+$/, '')
  return s.replace(/^www\./, '')
}

export const REPORT_QUESTIONS_MAX = 15
export const REPORT_QUESTION_MAX = 200

export const reportInputSchema = z.strictObject({
  siteUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => /^https?:\/\/[^\s/]+/i.test(v), ADDRESS_MESSAGE),
  businessName: z.string().trim().min(1, 'Give the business name').max(120),
  otherNames: z.array(z.string().trim().min(1).max(120)).max(5),
  place: z.string().trim().max(80).optional(),
  competitors: z
    .array(
      z.preprocess(
        (v) => (typeof v === 'string' ? competitorDomain(v) : v),
        z.string().regex(DOMAIN, 'Give a competitor as a domain, like example.com'),
      ),
    )
    .max(3),
})
export type ReportInput = z.infer<typeof reportInputSchema>

export const questionListSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, 'A question cannot be empty')
      .max(REPORT_QUESTION_MAX, 'Keep each question under 200 characters'),
  )
  .min(1, 'Keep at least one question')
  .max(REPORT_QUESTIONS_MAX, 'Ask at most 15 questions')
  .refine(
    (list) => new Set(list.map((q) => q.toLowerCase())).size === list.length,
    'Each question must be different',
  )
export type QuestionList = z.infer<typeof questionListSchema>

const text = (max: number) => z.string().max(max)

export const pageMeasurementSchema = z.strictObject({
  url: text(2000),
  status: z.number().int().min(0).max(599),
  redirectChain: z.array(text(2000)).max(5),
  title: text(1000).nullable(),
  titleLength: z.number().int().min(0),
  description: text(2000).nullable(),
  descriptionLength: z.number().int().min(0),
  h1Count: z.number().int().min(0),
  images: z.number().int().min(0),
  imagesMissingAlt: z.number().int().min(0),
  canonical: text(2000).nullable(),
  viewport: z.boolean(),
  jsonLdTypes: z.array(text(80)).max(30),
  internalLinks: z.array(text(2000)).max(300),
  lang: text(40).nullable(),
  textSample: text(4000),
})
export type PageMeasurement = z.infer<typeof pageMeasurementSchema>

export const AI_CRAWLERS = ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended'] as const

// Google PageSpeed for the main page on a phone. `mobile` is Lighthouse's performance score out of 100 (its name is
// kept from the first reports, which stored only that). Everything after it is absent on a report made before the
// fuller speed check: such a report reads as before, with its score or "not measured".
// `status`: 'ok' (Google measured it), 'not_set_up' (no key, and Google turned the free request away), 'unavailable'
// (Google gave an error, a reply that could not be read, or took too long). `field` is what real Chrome visitors saw
// over the last 28 days (Google's CrUX data); null when Google has too little of it, as for most small sites.
export const SPEED_STATUSES = ['ok', 'not_set_up', 'unavailable'] as const
export const SPEED_CATEGORIES = ['fast', 'average', 'slow'] as const
const speedCategory = z.enum(SPEED_CATEGORIES).nullable()
export const speedMeasurementSchema = z.strictObject({
  mobile: z.number().min(0).max(100).nullable(),
  status: z.enum(SPEED_STATUSES).optional(),
  lcpMs: z.number().int().min(0).max(600_000).nullable().optional(),
  cls: z.number().min(0).max(100).nullable().optional(),
  tbtMs: z.number().int().min(0).max(600_000).nullable().optional(),
  field: z
    .strictObject({
      overall: speedCategory,
      lcp: speedCategory,
      inp: speedCategory,
      cls: speedCategory,
      // True when Google had too little data for the page itself and gave the whole site's instead.
      wholeSite: z.boolean(),
    })
    .nullable()
    .optional(),
  note: text(300).nullable().optional(),
})
export type SpeedMeasurement = z.infer<typeof speedMeasurementSchema>

export const siteMeasurementsSchema = z.strictObject({
  measuredAt: z.iso.datetime(),
  host: text(253),
  pagesRead: z.number().int().min(0),
  pages: z.array(pageMeasurementSchema).max(40),
  robots: z.strictObject({
    present: z.boolean(),
    blocksSite: z.boolean(),
    blocksAiCrawlers: z.array(text(40)).max(10),
  }),
  sitemap: z.strictObject({ present: z.boolean(), urls: z.number().int().min(0) }),
  llmsTxt: z.boolean(),
  https: z.strictObject({ redirects: z.boolean().nullable() }),
  foreignRedirect: text(253).nullable(),
  duplicateTitleUrls: z.array(text(2000)).max(100),
  brokenLinks: z.array(z.strictObject({ from: text(2000), to: text(2000) })).max(200),
  speed: speedMeasurementSchema,
})
export type SiteMeasurements = z.infer<typeof siteMeasurementsSchema>

export const SEVERITIES = ['high', 'medium', 'low'] as const
export const findingSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  severity: z.enum(SEVERITIES),
  title: text(300),
  evidence: z.strictObject({
    urls: z.array(text(2000)).max(50),
    value: z.union([z.string().max(500), z.number()]).nullable(),
  }),
})
export type Finding = z.infer<typeof findingSchema>

export const probeResultSchema = z.strictObject({
  question: text(REPORT_QUESTION_MAX),
  answer: text(8000),
  sources: z.array(text(2000)).max(40),
  named: z.boolean(),
  namedSentence: text(1000).nullable(),
  cited: z.boolean(),
  otherDomains: z.array(text(253)).max(40),
  competitorsNamed: z.array(text(253)).max(10),
  notMeasured: z.boolean(),
  // Each question is put to the assistant several times (answers vary from run to run). These count the answers that
  // were measured, how many named the business and how many cited its site. Absent on an older report: one answer.
  timesAsked: z.number().int().min(1).max(10).optional(),
  timesNamed: z.number().int().min(0).max(10).optional(),
  timesCited: z.number().int().min(0).max(10).optional(),
})
export type ProbeResult = z.infer<typeof probeResultSchema>

// A second AI engine asked the same questions as Claude, the same number of times. Its answers are kept apart and
// never added to Claude's (`probes` stays Claude only, so older reports read as before). `status` says, in one word,
// why it may have no answers: 'not_set_up' (no key), 'unavailable' (it gave errors or has no price), 'cost_limit'
// (its own ceiling was reached). It is shown to the platform owner only, until the owner has compared it with the
// Gemini app.
export const ENGINES = ['gemini'] as const
export const ENGINE_STATUSES = ['ok', 'not_set_up', 'unavailable', 'cost_limit'] as const
export const engineResultSchema = z.strictObject({
  engine: z.enum(ENGINES),
  model: text(100),
  status: z.enum(ENGINE_STATUSES),
  note: text(300).nullable(),
  probes: z.array(probeResultSchema).max(REPORT_QUESTIONS_MAX),
})
export type EngineResult = z.infer<typeof engineResultSchema>

export const explainOutputSchema = z.strictObject({
  summary: text(1200),
  findings: z.array(z.strictObject({ id: text(60), meaning: text(600), action: text(600) })).max(40),
})
export type ExplainOutput = z.infer<typeof explainOutputSchema>

export const reportFailureSchema = z.strictObject({
  stage: z.enum(['read', 'measure', 'ask', 'write']),
  code: z.enum(['unreachable', 'blocked', 'not_html', 'not_english', 'internal']),
  message: text(300),
})
export type ReportFailure = z.infer<typeof reportFailureSchema>

export const REPORT_RESULT = 'site_report.v1'

// What the worker posts when the job ends. A failed report is a result (never an exception), so the queue does not
// retry a site that simply cannot be read.
export const reportResultSchema = z.strictObject({
  measurements: siteMeasurementsSchema.nullable(),
  findings: z.array(findingSchema).max(60),
  score: z.number().int().min(0).max(100).nullable(),
  questions: z.array(text(REPORT_QUESTION_MAX)).max(REPORT_QUESTIONS_MAX),
  probes: z.array(probeResultSchema).max(REPORT_QUESTIONS_MAX),
  // Absent on a result from a worker before the second engine: none.
  engines: z.array(engineResultSchema).max(ENGINES.length).default([]),
  summary: explainOutputSchema.nullable(),
  partial: z.boolean(),
  partialReasons: z.array(text(300)).max(20),
  failure: reportFailureSchema.nullable(),
})
export type ReportResult = z.infer<typeof reportResultSchema>

export const progressSchema = z.strictObject({
  stage: z.enum(['read', 'measure', 'ask', 'write']),
  done: z.number().int().min(0),
  of: z.number().int().min(0),
})
export type ReportProgress = z.infer<typeof progressSchema>

// What changed since the report before it, worked out by code from the two stored reports (see compare.ts).
const comparedFinding = z.strictObject({ id: text(60), severity: z.enum(SEVERITIES), title: text(300) })
export const reportComparisonSchema = z.strictObject({
  previousReportId: z.uuid(),
  previousAt: z.iso.datetime(),
  scoreChange: z.number().int().nullable(),
  fixed: z.array(comparedFinding),
  newlyBroken: z.array(comparedFinding),
  stillOpen: z.array(comparedFinding),
  // Whether the move in how often AI answers named the business is bigger than chance: 'more' or 'fewer' only when it
  // passes the margin of error for that many answers, 'too_few' when either month has too few answers to tell.
  aiNamedChange: z.enum(['more', 'fewer', 'about_the_same', 'too_few']),
  aiNamedBefore: z.number().int().min(0),
  aiNamedAfter: z.number().int().min(0),
  citedBefore: z.number().int().min(0),
  citedAfter: z.number().int().min(0),
  askedBefore: z.number().int().min(0),
  askedAfter: z.number().int().min(0),
  // True when every question asked now was asked before, so the AI counts are like for like.
  sameQuestions: z.boolean(),
  competitorsSeen: z.array(text(253)),
  newCompetitors: z.array(text(253)),
  // The same move for each second engine, worked out on that engine's answers alone (never pooled with Claude's).
  // Present for the platform owner only.
  engines: z
    .array(
      z.strictObject({
        engine: z.enum(ENGINES),
        aiNamedChange: z.enum(['more', 'fewer', 'about_the_same', 'too_few']),
        aiNamedBefore: z.number().int().min(0),
        aiNamedAfter: z.number().int().min(0),
        citedBefore: z.number().int().min(0),
        citedAfter: z.number().int().min(0),
        askedBefore: z.number().int().min(0),
        askedAfter: z.number().int().min(0),
      }),
    )
    .optional(),
})
export type ReportComparison = z.infer<typeof reportComparisonSchema>

// What core returns for one report. The cost and the second engines are present only for the platform owner.
export const reportViewSchema = z.strictObject({
  id: z.uuid(),
  state: z.enum(['queued', 'running', 'ready', 'failed']),
  siteUrl: text(300),
  businessName: text(120),
  otherNames: z.array(text(120)),
  place: text(80).nullable(),
  competitors: z.array(text(253)),
  rerunOf: z.uuid().nullable(),
  progress: progressSchema.nullable(),
  measurements: siteMeasurementsSchema.nullable(),
  findings: z.array(findingSchema),
  questions: z.array(text(REPORT_QUESTION_MAX)),
  probes: z.array(probeResultSchema),
  summary: explainOutputSchema.nullable(),
  score: z.number().int().nullable(),
  scoreChange: z.number().int().nullable(),
  // Against the ready report before it; null for a report that is not ready or has none before it.
  comparison: reportComparisonSchema.nullable(),
  // 'monthly' when the platform's monthly check started it.
  source: z.enum(['owner', 'monthly']),
  partial: z.boolean(),
  partialReasons: z.array(text(300)),
  failure: reportFailureSchema.nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  costUsdMicros: z.string().optional(),
  // The second engines' answers: present for the platform owner only, like the cost.
  engines: z.array(engineResultSchema).optional(),
})
export type ReportView = z.infer<typeof reportViewSchema>

// What core hands the worker when it starts a report. `reuse` (a re-run) carries the stored crawl, findings and
// score so the site is not read again; `questions` is the list to ask (a re-run), or null for the writer to make one.
export const reportJobInputSchema = z.strictObject({
  reportId: z.uuid(),
  input: reportInputSchema,
  reuse: z
    .strictObject({
      measurements: siteMeasurementsSchema,
      findings: z.array(findingSchema).max(60),
      score: z.number().int().min(0).max(100).nullable(),
    })
    .nullable(),
  questions: z.array(text(REPORT_QUESTION_MAX)).max(REPORT_QUESTIONS_MAX).nullable(),
  // What the business has confirmed about itself (its facts), for the question writer to use when the site shows no
  // readable text. Only the monthly check sends it; an owner's report is written from the form alone.
  facts: z.array(text(300)).max(10).optional(),
  // The cost ceiling for this report and the price of each model it may call, in micro-USD (strings: bigint).
  ceilingUsdMicros: z.string().regex(/^\d{1,15}$/),
  // The second engine to ask beside Claude, with its own ceiling. Its price is in `prices` when one is recorded; a
  // missing price is not a reason to refuse the report (the engine is then marked unavailable). Absent: not asked.
  gemini: z
    .strictObject({
      model: z.string().regex(/^gemini-[a-z0-9.-]{1,60}$/),
      ceilingUsdMicros: z.string().regex(/^\d{1,15}$/),
    })
    .optional(),
  prices: z.record(
    z.string(),
    z.strictObject({
      inputMicros: z.string().regex(/^\d{1,15}$/),
      outputMicros: z.string().regex(/^\d{1,15}$/),
      searchMicros: z.string().regex(/^\d{1,15}$/),
    }),
  ),
})
export type ReportJobInput = z.infer<typeof reportJobInputSchema>
