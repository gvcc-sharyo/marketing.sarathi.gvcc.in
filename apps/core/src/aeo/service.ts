import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import {
  AEO_RESULT,
  aeoInputSchema,
  aeoJobInputSchema,
  aeoStoredSchema,
  findingSchema,
  probeResultSchema,
  type AeoInput,
  type AeoStored,
} from '@mkt/shared'
import { z } from 'zod'
import { refuseIfStopped } from '../content/plan.ts'
import { AppError } from '../errors.ts'
import { createJob, createRun, type JobsDeps } from '../jobs/service.ts'
import { buildBriefChoicesInput } from '../onboarding/brief-choices.ts'
import { confirmCustomerFacts } from '../onboarding/customer-facts.ts'
import { clip } from '../onboarding/input-text.ts'
import { pricesFor } from '../reports/service.ts'

// Answers for AI search: once a month, for a business that bought the AEO service, the answers agent writes a few
// answer-style items and a short list of things to do by hand, from the business's confirmed facts and the month's
// website report. The items become content items waiting for approval (aeo/results.ts); nothing is posted anywhere.

export const AEO_AGENT = 'aeo'
// The most one run may spend: two attempts at the model's output limit sit well under it. In micro-USD.
export const DEFAULT_AEO_CEILING = 500_000n
// A month's run that failed this many times is left alone until next month, so a business that cannot be answered does
// not cost a try on every tick.
export const MAX_FAILED_TRIES = 3
export const INTERNAL_MESSAGE = 'Something went wrong while writing these answers. We will try again.'
export const NOTHING_USABLE =
  'Nothing could be written from the facts we have that passed our checks. We will try again.'

export interface AeoDeps extends Pick<JobsDeps, 'queue' | 'backlogLimit' | 'audit' | 'now'> {
  ceilingUsdMicros: bigint
}

const IST_OFFSET_MS = 5.5 * 3_600_000
// The calendar date (YYYY-MM-DD) of a moment in India: monthStartIst is midnight there, which is the day before in UTC.
export const monthDate = (moment: Date): string =>
  new Date(moment.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const

// What the agent reads of the month's report: the AI questions it measured, how many answers named the business and who
// was named or cited instead, and the website's problems worst first. Strings are clipped and blanks dropped.
export function reportDigest(row: {
  created_at: Date
  probes: unknown
  findings: unknown
}): AeoInput['report'] {
  const probes = z.array(probeResultSchema).safeParse(row.probes ?? [])
  const findings = z.array(findingSchema).safeParse(row.findings ?? [])
  const questions = (probes.success ? probes.data : [])
    .filter((p) => !p.notMeasured)
    .map((p) => ({
      question: clip(p.question, 200),
      timesAsked: p.timesAsked ?? 1,
      timesNamed: p.timesNamed ?? (p.named ? 1 : 0),
      competitorsNamed: p.competitorsNamed.flatMap((d) => clip(d, 253) ?? []).slice(0, 10),
      sitesCited: p.otherDomains.flatMap((d) => clip(d, 253) ?? []).slice(0, 10),
    }))
    .flatMap((q) => (q.question === null ? [] : [{ ...q, question: q.question }]))
    // Where the business was named least come first; the agent works down the list.
    .sort((a, b) => a.timesNamed / a.timesAsked - b.timesNamed / b.timesAsked)
    .slice(0, 15)
  return {
    month: monthDate(row.created_at).slice(0, 7),
    questions,
    findings: (findings.success ? findings.data : [])
      .slice()
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
      .flatMap((f) => clip(f.title, 300) ?? [])
      .slice(0, 10),
  }
}

// Starts this month's run for one business, or says it was done already. Refuses, with a code, when it cannot be done
// now: the business is not active or stopped, its service is not on, the agent is not released, there is no report for
// the month yet, no confirmed fact, or the run keeps failing.
export async function startAeoBatch(
  pool: Pool,
  deps: AeoDeps,
  brandId: string,
  monthStart: Date,
): Promise<{ done: true } | { done: false; aeoId: string }> {
  return withBrand(pool, brandId, async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`aeo:${brandId}`])
    const brand = await client.query<{ status: string; self_serve: boolean }>(
      'select status, self_serve from app.brand where id = $1',
      [brandId],
    )
    const status = brand.rows[0]?.status
    if (!status || status === 'closed' || status === 'offboarding') {
      throw new AppError(409, 'brand_not_active', 'This business is not active, so nothing is written.')
    }
    await refuseIfStopped(client, brandId)
    const service = await client.query<{ state: string }>(
      `select state from app.brand_service where brand_id = $1 and service_key = 'aeo'`,
      [brandId],
    )
    if (!['setting_up', 'working'].includes(service.rows[0]?.state ?? '')) {
      throw new AppError(409, 'service_off', 'The answers service is not on for this business.')
    }
    const month = await client.query<{ state: string }>(
      'select state from app.aeo_batch where brand_id = $1 and month = $2::date',
      [brandId, monthDate(monthStart)],
    )
    if (month.rows.some((r) => r.state !== 'failed')) return { done: true }
    if (month.rows.length >= MAX_FAILED_TRIES) {
      throw new AppError(409, 'keeps_failing', 'This month’s answers failed several times.')
    }
    const live = await client.query<{ id: string; model: string }>(
      'select id, model from app.agent_definition_version where live and agent = $1',
      [AEO_AGENT],
    )
    const pinned = live.rows[0]
    if (!pinned) throw new AppError(503, 'agent_unavailable', 'The answers agent is not released yet.')
    // This month's report, once it has finished: the questions and who the assistants named come from it.
    const report = await client.query<{
      id: string
      place: string | null
      created_at: Date
      probes: unknown
      findings: unknown
    }>(
      `select id, place, created_at, probes, findings from app.site_report
        where brand_id = $1 and state = 'ready' and created_at >= $2
        order by created_at desc, id desc limit 1`,
      [brandId, monthStart],
    )
    const latest = report.rows[0]
    if (!latest) throw new AppError(409, 'no_report_yet', 'This month’s website check has not finished yet.')
    const facts = await client.query(
      `select 1 from app.verified_fact where brand_id = $1 and status = 'active' limit 1`,
      [brandId],
    )
    let hasFact = facts.rows.length > 0
    if (!hasFact && brand.rows[0]?.self_serve === true) {
      hasFact = (await confirmCustomerFacts(client, deps, { brandId, now: deps.now() })).confirmed > 0
    }
    if (!hasFact) {
      throw new AppError(409, 'facts_needed', 'No fact is confirmed yet, so nothing can be written.')
    }
    const base = await buildBriefChoicesInput(client, brandId)
    const now = deps.now()
    const input = aeoInputSchema.parse({
      today: now.toISOString().slice(0, 10),
      brandName: base.brandName,
      place: latest.place ? clip(latest.place, 80) : null,
      profile: base.profile,
      facts: base.facts,
      rules: base.rules,
      report: reportDigest(latest),
    })
    const runId = await createRun(client, brandId, {
      agent: AEO_AGENT,
      definitionVersionId: pinned.id,
      startedByKind: 'system',
      startedById: null,
    })
    const inserted = await client.query<{ id: string }>(
      `insert into app.aeo_batch (brand_id, month, report_id, run_id) values ($1, $2::date, $3, $4) returning id`,
      [brandId, monthDate(monthStart), latest.id, runId],
    )
    const aeoId = inserted.rows[0]!.id
    await createJob(client, deps, brandId, {
      runId,
      jobClass: 'production',
      input: aeoJobInputSchema.parse({
        aeoId,
        input,
        ceilingUsdMicros: deps.ceilingUsdMicros.toString(),
        prices: await pricesFor(client, [pinned.model], '', now.toISOString().slice(0, 10)),
      }),
      expectedResultType: AEO_RESULT,
      agent: AEO_AGENT,
    })
    await deps.audit.record(
      {
        action: 'aeo.started',
        actor: null,
        actorKind: 'system',
        brandId,
        subject: aeoId,
        outcome: 'success',
        detail: { reportId: latest.id, questions: input.report.questions.length, facts: input.facts.length },
      },
      client,
    )
    return { done: false, aeoId }
  })
}

// ---- What the customer's screen reads. ----

export interface AeoItemView {
  itemId: string
  versionId: string | null
  shape: string
  title: string
  why: string | null
  // Where the item's current version stands: waiting for approval, approved, rejected, and so on.
  state: string | null
}

export interface AeoView {
  // The answers agent has a live release, so a month's answers can be written.
  available: boolean
  // The customer's AEO service state, or null when they did not buy it.
  service: string | null
  batch: {
    id: string
    month: string
    state: 'working' | 'ready' | 'failed'
    failure: string | null
    createdAt: string
    finishedAt: string | null
    items: AeoItemView[]
    tasks: AeoStored['tasks']
    needs: AeoStored['needs']
    // How many items the checks turned away; the customer is told there were some, not why.
    droppedCount: number
  } | null
}

async function itemsOf(client: PoolClient, brandId: string, stored: AeoStored): Promise<AeoItemView[]> {
  const out: AeoItemView[] = []
  for (const item of stored.items) {
    const found = await client.query<{ version_id: string | null; state: string | null; why: unknown }>(
      `select i.current_version_id as version_id, s.state::text as state, v.provenance->>'why' as why
         from app.content_item i
         left join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
         left join app.content_version_state s on s.brand_id = i.brand_id and s.content_version_id = i.current_version_id
        where i.brand_id = $1 and i.id = $2`,
      [brandId, item.itemId],
    )
    const row = found.rows[0]
    out.push({
      itemId: item.itemId,
      versionId: row?.version_id ?? null,
      shape: item.shape,
      title: item.title,
      why: typeof row?.why === 'string' ? row.why : null,
      state: row?.state ?? null,
    })
  }
  return out
}

// The latest month's batch for a business, with the items it made and where each stands.
export async function readAnswers(pool: Pool, brandId: string): Promise<AeoView> {
  return withBrand(pool, brandId, async (client) => {
    const live = await client.query(
      'select 1 from app.agent_definition_version where live and agent = $1 limit 1',
      [AEO_AGENT],
    )
    const service = await client.query<{ state: string }>(
      `select state from app.brand_service where brand_id = $1 and service_key = 'aeo'`,
      [brandId],
    )
    const found = await client.query<{
      id: string
      month: Date
      state: 'working' | 'ready' | 'failed'
      failure: string | null
      result: unknown
      created_at: Date
      finished_at: Date | null
    }>(
      `select id, month, state, failure, result, created_at, finished_at from app.aeo_batch
        where brand_id = $1 order by month desc, created_at desc, id desc limit 1`,
      [brandId],
    )
    const row = found.rows[0]
    const stored = row?.result ? aeoStoredSchema.safeParse(row.result) : null
    return {
      available: live.rows.length > 0,
      service: service.rows[0]?.state ?? null,
      batch: row
        ? {
            id: row.id,
            month: row.month.toISOString().slice(0, 10),
            state: row.state,
            failure: row.failure,
            createdAt: row.created_at.toISOString(),
            finishedAt: row.finished_at ? row.finished_at.toISOString() : null,
            items: stored?.success ? await itemsOf(client, brandId, stored.data) : [],
            tasks: stored?.success ? stored.data.tasks : [],
            needs: stored?.success ? stored.data.needs : [],
            droppedCount: stored?.success ? stored.data.dropped.length : 0,
          }
        : null,
    }
  })
}
