import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import {
  compareReports,
  engineResultSchema,
  progressSchema,
  REPORT_RESULT,
  reportJobInputSchema,
  type ReportComparison,
  type ReportInput,
  type ReportView,
} from '@mkt/shared'
import { refuseIfStopped } from '../content/plan.ts'
import { searchServicesPaused } from '../content/paused-services.ts'
import { AppError } from '../errors.ts'
import { createJob, createRun, requireCurrentAttempt, type JobsDeps } from '../jobs/service.ts'
import type { AttemptClaims } from '../jobs/token.ts'

// The website report: one row per run in app.site_report, one job (site_report.v1) that fills it.
export const REPORT_AGENTS = ['report_questions', 'report_probe', 'report_explain'] as const
// The job pins the probe's files (createJob takes one agent); all three must have a live release to start.
const PINNED_AGENT = 'report_probe'

export interface ReportDeps extends Pick<JobsDeps, 'queue' | 'backlogLimit' | 'audit' | 'now'> {
  // The most one report may spend, in micro-USD (config REPORT_COST_CEILING_USD).
  ceilingUsdMicros: bigint
  // The second engine asked beside Claude, with its own ceiling. Absent: only Claude is asked.
  gemini?: ReportGemini
}

// Config REPORT_GEMINI_MODEL and REPORT_GEMINI_CEILING_USD (micro-USD here).
export interface ReportGemini {
  model: string
  ceilingUsdMicros: bigint
}
export const DEFAULT_REPORT_GEMINI: ReportGemini = {
  model: 'gemini-3.5-flash-lite',
  ceilingUsdMicros: 1_250_000n,
}

interface Actor {
  userId: string
}

const INTERNAL_MESSAGE = 'Something went wrong while checking this website. Try again.'

type Row = {
  id: string
  state: 'queued' | 'running' | 'ready' | 'failed'
  site_url: string
  business_name: string
  other_names: string[]
  place: string | null
  competitors: string[]
  rerun_of: string | null
  run_id: string | null
  progress: unknown
  measurements: ReportView['measurements']
  findings: ReportView['findings'] | null
  questions: string[] | null
  probes: ReportView['probes'] | null
  engines: unknown
  summary: ReportView['summary']
  score: number | null
  partial: boolean
  partial_reasons: string[]
  failure: ReportView['failure']
  source: 'owner' | 'monthly'
  created_at: Date
  finished_at: Date | null
}

const COLUMNS = `id, state, site_url, business_name, other_names, place, competitors, rerun_of, run_id, progress,
  measurements, findings, questions, probes, engines, summary, score, partial, partial_reasons, failure, source,
  created_at, finished_at`

// The stored second-engine answers, read leniently: a row that does not parse shows none rather than failing the view.
const enginesOf = (stored: unknown): NonNullable<ReportView['engines']> => {
  const parsed = engineResultSchema.array().safeParse(stored ?? [])
  return parsed.success ? parsed.data : []
}

// The change since the report before it: the previous ready report of the same brand that has a score.
async function previousScore(client: PoolClient, brandId: string, row: Row): Promise<number | null> {
  const found = await client.query<{ score: number }>(
    `select score from app.site_report
      where brand_id = $1 and state = 'ready' and score is not null and (created_at, id) < ($2, $3)
      order by created_at desc, id desc limit 1`,
    [brandId, row.created_at, row.id],
  )
  return found.rows[0]?.score ?? null
}

// What changed since the ready report before this one (any report with a score or not), worked out by code. The
// second engines are compared for the platform owner only (each on its own answers).
async function comparisonFor(
  client: PoolClient,
  brandId: string,
  row: Row,
  withEngines: boolean,
): Promise<ReportComparison | null> {
  const found = await client.query<{
    id: string
    created_at: Date
    score: number | null
    findings: ReportView['findings'] | null
    probes: ReportView['probes'] | null
    engines: unknown
    speed_score: unknown
  }>(
    `select id, created_at, score, findings, probes, engines, measurements->'speed'->'mobile' as speed_score
       from app.site_report
      where brand_id = $1 and state = 'ready' and (created_at, id) < ($2, $3)
      order by created_at desc, id desc limit 1`,
    [brandId, row.created_at, row.id],
  )
  const before = found.rows[0]
  if (!before) return null
  return compareReports(
    {
      id: before.id,
      createdAt: before.created_at.toISOString(),
      score: before.score,
      findings: before.findings ?? [],
      probes: before.probes ?? [],
      ...(withEngines ? { engines: enginesOf(before.engines) } : {}),
      speedMeasured: typeof before.speed_score === 'number',
    },
    {
      id: row.id,
      createdAt: row.created_at.toISOString(),
      score: row.score,
      findings: row.findings ?? [],
      probes: row.probes ?? [],
      ...(withEngines ? { engines: enginesOf(row.engines) } : {}),
      speedMeasured: typeof row.measurements?.speed.mobile === 'number',
    },
  )
}

// `forPlatformOwner` adds what only the platform owner sees: the cost, and the second engines' answers (Gemini is
// not shown to customers until the owner has compared it with the Gemini app).
async function viewOf(
  client: PoolClient,
  brandId: string,
  row: Row,
  forPlatformOwner: boolean,
): Promise<ReportView> {
  const before =
    row.state === 'ready' && row.score !== null ? await previousScore(client, brandId, row) : null
  const progress =
    row.state === 'running' || row.state === 'queued' ? progressSchema.safeParse(row.progress) : null
  const view: ReportView = {
    id: row.id,
    state: row.state,
    siteUrl: row.site_url,
    businessName: row.business_name,
    otherNames: row.other_names,
    place: row.place,
    competitors: row.competitors,
    rerunOf: row.rerun_of,
    progress: progress?.success ? progress.data : null,
    measurements: row.measurements,
    findings: row.findings ?? [],
    questions: row.questions ?? [],
    probes: row.probes ?? [],
    summary: row.summary,
    score: row.score,
    scoreChange: before !== null && row.score !== null ? row.score - before : null,
    comparison: row.state === 'ready' ? await comparisonFor(client, brandId, row, forPlatformOwner) : null,
    source: row.source,
    partial: row.partial,
    partialReasons: row.partial_reasons,
    failure: row.failure,
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at ? row.finished_at.toISOString() : null,
  }
  if (forPlatformOwner) view.engines = enginesOf(row.engines)
  if (forPlatformOwner && row.run_id) {
    const cost = await client.query<{ usd: string }>(
      'select coalesce(sum(usd_micros), 0)::text as usd from app.cost_ledger where brand_id = $1 and run_id = $2',
      [brandId, row.run_id],
    )
    view.costUsdMicros = cost.rows[0]?.usd ?? '0'
  }
  return view
}

export async function readReport(
  pool: Pool,
  brandId: string,
  reportId: string,
  forPlatformOwner: boolean,
): Promise<ReportView> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<Row>(
      `select ${COLUMNS} from app.site_report where brand_id = $1 and id = $2`,
      [brandId, reportId],
    )
    const row = found.rows[0]
    if (!row) throw new AppError(404, 'not_found', 'There is nothing at this address.')
    return viewOf(client, brandId, row, forPlatformOwner)
  })
}

export interface ReportListItem {
  id: string
  createdAt: string
  // Which site was checked: a business may have checked more than one.
  siteUrl: string
  state: ReportView['state']
  score: number | null
  scoreChange: number | null
  partial: boolean
}

// Newest first. Each ready report is compared with the ready one before it.
export async function listReports(pool: Pool, brandId: string): Promise<ReportListItem[]> {
  return withBrand(pool, brandId, async (client) => {
    const { rows } = await client.query<{
      id: string
      created_at: Date
      state: ReportView['state']
      score: number | null
      partial: boolean
      site_url: string
    }>(
      `select id, created_at, site_url, state, score, partial from app.site_report
        where brand_id = $1 order by created_at, id`,
      [brandId],
    )
    let last: number | null = null
    const items = rows.map((r) => {
      const scored = r.state === 'ready' && r.score !== null
      const change = scored && last !== null ? r.score! - last : null
      if (scored) last = r.score
      return {
        id: r.id,
        createdAt: r.created_at.toISOString(),
        siteUrl: r.site_url,
        state: r.state,
        score: r.score,
        scoreChange: change,
        partial: r.partial,
      }
    })
    return items.reverse()
  })
}

export async function pricesFor(
  client: PoolClient,
  models: string[],
  probeModel: string,
  today: string,
): Promise<Record<string, { inputMicros: string; outputMicros: string; searchMicros: string }>> {
  const out: Record<string, { inputMicros: string; outputMicros: string; searchMicros: string }> = {}
  for (const model of models) {
    const price = await client.query<{
      input_micros: string
      output_micros: string
      search_micros: string | null
    }>(
      `select input_micros, output_micros, search_micros from app.model_price
        where model = $1 and effective_from <= $2::date order by effective_from desc limit 1`,
      [model, today],
    )
    const p = price.rows[0]
    if (!p || (model === probeModel && p.search_micros === null)) {
      throw new AppError(
        503,
        'price_missing',
        'The price of the AI model is not recorded, so a report cannot be started.',
      )
    }
    out[model] = {
      inputMicros: p.input_micros,
      outputMicros: p.output_micros,
      searchMicros: p.search_micros ?? '0',
    }
  }
  return out
}

// The latest price of a model that searches, or null when none is recorded or it has no search price.
async function searchPriceFor(
  client: PoolClient,
  model: string,
  today: string,
): Promise<{ inputMicros: string; outputMicros: string; searchMicros: string } | null> {
  const price = await client.query<{
    input_micros: string
    output_micros: string
    search_micros: string | null
  }>(
    `select input_micros, output_micros, search_micros from app.model_price
      where model = $1 and effective_from <= $2::date order by effective_from desc limit 1`,
    [model, today],
  )
  const p = price.rows[0]
  if (!p || p.search_micros === null) return null
  return { inputMicros: p.input_micros, outputMicros: p.output_micros, searchMicros: p.search_micros }
}

interface StartOptions {
  rerunOf?: string
  questions?: string[]
  // Confirmed facts about the business, used for the questions when the site has no readable text.
  facts?: string[]
  // Who asked: the platform owner (default) or the monthly tick, which has no person to name.
  source?: 'owner' | 'monthly'
}

// Starts a report on a brand (a customer or a prospect). One report runs at a time per brand.
export async function startReport(
  pool: Pool,
  deps: ReportDeps,
  brandId: string,
  actor: Actor | null,
  body: ReportInput,
  options: StartOptions = {},
): Promise<{ reportId: string }> {
  return withBrand(pool, brandId, async (client) => {
    // One start at a time per brand, so two clicks cannot both pass the running check.
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`site_report:${brandId}`])
    const brand = await client.query<{ status: string }>('select status from app.brand where id = $1', [
      brandId,
    ])
    // A brand that is onboarding, active or paused may be checked; one being closed may not.
    if (!brand.rows[0] || brand.rows[0].status === 'closed' || brand.rows[0].status === 'offboarding') {
      throw new AppError(409, 'brand_not_active', 'This brand is not active, so a report cannot be started.')
    }
    await refuseIfStopped(client, brandId)
    if (await searchServicesPaused(client, brandId)) {
      throw new AppError(
        409,
        'services_paused',
        'The customer has paused their search services, so no website check is started. Ask them to start the service again.',
      )
    }
    const running = await client.query(
      `select 1 from app.site_report where brand_id = $1 and state in ('queued', 'running') limit 1`,
      [brandId],
    )
    if (running.rows.length > 0) {
      throw new AppError(
        409,
        'report_running',
        'A report is already running for this brand. Wait for it to finish.',
      )
    }
    const live = await client.query<{ id: string; agent: string; model: string }>(
      'select id, agent, model from app.agent_definition_version where live and agent = any($1::text[])',
      [REPORT_AGENTS],
    )
    const pinned = live.rows.find((r) => r.agent === PINNED_AGENT)
    if (!pinned || REPORT_AGENTS.some((a) => !live.rows.some((r) => r.agent === a))) {
      throw new AppError(
        503,
        'agent_unavailable',
        'The report agents have no live release yet. Release the three report agents, then start again.',
      )
    }
    let reuse: { measurements: unknown; findings: unknown; score: number | null } | null = null
    if (options.rerunOf) {
      const original = await client.query<{
        state: string
        measurements: unknown
        findings: unknown
        score: number | null
      }>('select state, measurements, findings, score from app.site_report where brand_id = $1 and id = $2', [
        brandId,
        options.rerunOf,
      ])
      const o = original.rows[0]
      if (!o) throw new AppError(404, 'not_found', 'There is nothing at this address.')
      if (o.state !== 'ready' || !o.measurements) {
        throw new AppError(409, 'report_not_ready', 'Only a finished report can be asked again.')
      }
      reuse = { measurements: o.measurements, findings: o.findings ?? [], score: o.score }
    }
    const runId = await createRun(client, brandId, {
      agent: PINNED_AGENT,
      definitionVersionId: pinned.id,
      startedByKind: actor ? 'user' : 'system',
      startedById: actor ? actor.userId : null,
    })
    const inserted = await client.query<{ id: string }>(
      `insert into app.site_report
         (brand_id, state, site_url, business_name, other_names, place, competitors, rerun_of, run_id, created_by,
          source)
       values ($1, 'queued', $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [
        brandId,
        body.siteUrl,
        body.businessName,
        body.otherNames,
        body.place ? body.place : null,
        body.competitors,
        options.rerunOf ?? null,
        runId,
        actor ? actor.userId : null,
        options.source ?? 'owner',
      ],
    )
    const reportId = inserted.rows[0]!.id
    const today = deps.now().toISOString().slice(0, 10)
    const models = [...new Set(live.rows.map((r) => r.model))]
    const prices = await pricesFor(client, models, pinned.model, today)
    // Gemini's price is looked up but never required: without it the worker marks Gemini unavailable and the report
    // goes on with Claude.
    const geminiPrice = deps.gemini ? await searchPriceFor(client, deps.gemini.model, today) : null
    if (deps.gemini && geminiPrice) prices[deps.gemini.model] = geminiPrice
    const jobInput = reportJobInputSchema.parse({
      reportId,
      input: { ...body, place: body.place || undefined },
      reuse,
      questions: options.questions ?? null,
      ...(options.facts && options.facts.length > 0 ? { facts: options.facts } : {}),
      ceilingUsdMicros: deps.ceilingUsdMicros.toString(),
      prices,
      ...(deps.gemini
        ? {
            gemini: {
              model: deps.gemini.model,
              ceilingUsdMicros: deps.gemini.ceilingUsdMicros.toString(),
            },
          }
        : {}),
    })
    await createJob(client, deps, brandId, {
      runId,
      jobClass: 'production',
      input: jobInput,
      expectedResultType: REPORT_RESULT,
      agent: PINNED_AGENT,
    })
    await deps.audit.record(
      {
        action: options.rerunOf ? 'report.rerun_started' : 'report.started',
        actor: actor ? actor.userId : null,
        brandId,
        subject: reportId,
        outcome: 'success',
        detail: {
          reportId,
          rerunOf: options.rerunOf ?? null,
          questions: options.questions?.length ?? null,
          source: options.source ?? 'owner',
        },
      },
      client,
    )
    return { reportId }
  })
}

// The worker's progress call: the report of the job's own run, while it is running. The job's current attempt is
// checked by the route; a report that is not this job's, or is finished, is left alone.
export async function recordProgress(
  deps: JobsDeps,
  claims: AttemptClaims,
  reportId: string,
  progress: unknown,
): Promise<void> {
  await withBrand(deps.pool, claims.brandId, async (client) => {
    await requireCurrentAttempt(client, deps, claims)
    await client.query(
      `update app.site_report r
          set state = 'running', progress = $4::jsonb
         from app.job_input j
        where r.brand_id = $1 and r.id = $2 and j.brand_id = r.brand_id and j.job_id = $3 and j.run_id = r.run_id
          and r.state in ('queued', 'running')`,
      [claims.brandId, reportId, claims.jobId, JSON.stringify(progress)],
    )
  })
}

export { INTERNAL_MESSAGE }
