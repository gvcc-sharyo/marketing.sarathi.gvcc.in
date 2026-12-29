import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import {
  TREND_RESULT,
  parseTrendResult,
  trendInputSchema,
  trendJobInputSchema,
  type IdeaAsk,
  type TrendResult,
} from '@mkt/shared'
import { refuseIfStopped } from '../content/plan.ts'
import { AppError } from '../errors.ts'
import { createJob, createRun, type JobsDeps } from '../jobs/service.ts'
import { makeOptionsOf, type MakeOption } from '../estimates/prices.ts'
import { latestForIdea, type EstimateRow } from '../estimates/service.ts'
import { buildBriefChoicesInput } from '../onboarding/brief-choices.ts'
import { confirmCustomerFacts } from '../onboarding/customer-facts.ts'
import { monthBounds } from '../spending/ledger.ts'

// Ideas and scripts: a customer asks the trend agent, which researches the web and writes something to read. It makes
// nothing and costs the customer nothing: the agent's work is in the fee, up to a number of asks a month.
export const IDEAS_PER_MONTH = 40
// How many asks may be at work at once for one business.
export const IDEAS_AT_ONCE = 2

const AGENT = 'trend'

export type IdeaDeps = Pick<JobsDeps, 'queue' | 'backlogLimit' | 'audit' | 'now'>

export interface IdeaRow {
  id: string
  kind: IdeaAsk['kind']
  request: string
  place: string | null
  seconds: number | null
  source: 'customer' | 'weekly'
  state: 'working' | 'ready' | 'failed'
  saved: boolean
  failure: string | null
  createdAt: string
  finishedAt: string | null
}

type Row = {
  id: string
  kind: IdeaAsk['kind']
  request: string
  place: string | null
  seconds: number | null
  source: 'customer' | 'weekly'
  state: 'working' | 'ready' | 'failed'
  saved: boolean
  failure: string | null
  created_at: Date
  finished_at: Date | null
  result?: unknown
}

const COLUMNS = 'id, kind, request, place, seconds, source, state, saved, failure, created_at, finished_at'
const rowOf = (r: Row): IdeaRow => ({
  id: r.id,
  kind: r.kind,
  request: r.request,
  place: r.place,
  seconds: r.seconds,
  source: r.source,
  state: r.state,
  saved: r.saved,
  failure: r.failure,
  createdAt: r.created_at.toISOString(),
  finishedAt: r.finished_at ? r.finished_at.toISOString() : null,
})

export const INTERNAL_MESSAGE = 'Something went wrong while writing this. Ask again.'
const NOT_ON = 'Ideas and scripts are not switched on yet. We will tell you when they are.'
// To a self-serve customer, whose facts come from their own questionnaire; `details.questionnaire` says so to the
// dashboard, which links to it. It names the questions whose answers become facts (customer-facts.ts), and says what
// the questionnaire cannot hold yet, so a customer is not left looking for it.
export const FACTS_FROM_QUESTIONNAIRE =
  'Finish your business questionnaire first. What we write rests on the facts you give there: what you sell, your main products or services, the places you serve, what only you sell and any certifications. Answer at least one. The questionnaire does not ask for opening hours yet, so posts cannot state them.'

// The asks counted against this month's allowance: every one that did not fail (a failed one cost the customer nothing
// and is given back).
async function usedThisMonth(client: PoolClient, brandId: string, now: Date): Promise<number> {
  const { from, to } = monthBounds(now)
  const found = await client.query<{ n: number }>(
    `select count(*)::int as n from app.idea
      where brand_id = $1 and source = 'customer' and state <> 'failed' and created_at >= $2 and created_at < $3`,
    [brandId, from, to],
  )
  return found.rows[0]!.n
}

export async function ideaUsage(
  client: PoolClient,
  brandId: string,
  now: Date,
): Promise<{ used: number; limit: number; resetsOn: string }> {
  return {
    used: await usedThisMonth(client, brandId, now),
    limit: IDEAS_PER_MONTH,
    resetsOn: monthBounds(now).to.toISOString().slice(0, 10),
  }
}

export async function listIdeas(
  pool: Pool,
  brandId: string,
  now: Date,
): Promise<{ available: boolean; usage: Awaited<ReturnType<typeof ideaUsage>>; items: IdeaRow[] }> {
  return withBrand(pool, brandId, async (client) => {
    const live = await client.query(
      'select 1 from app.agent_definition_version where live and agent = $1 limit 1',
      [AGENT],
    )
    const rows = await client.query<Row>(
      `select ${COLUMNS} from app.idea where brand_id = $1 order by created_at desc limit 100`,
      [brandId],
    )
    return {
      available: live.rows.length > 0,
      usage: await ideaUsage(client, brandId, now),
      items: rows.rows.map(rowOf),
    }
  })
}

// Where the post a picture was made into stands now (its current version's state), so the idea can say so.
async function withPostState(
  client: PoolClient,
  brandId: string,
  estimate: EstimateRow | null,
): Promise<(EstimateRow & { postState: string | null }) | null> {
  if (estimate === null) return null
  if (estimate.contentItemId === null) return { ...estimate, postState: null }
  const found = await client.query<{ state: string }>(
    `select s.state::text as state
       from app.content_item i join app.content_version_state s
         on s.brand_id = i.brand_id and s.content_version_id = i.current_version_id
      where i.brand_id = $1 and i.id = $2`,
    [brandId, estimate.contentItemId],
  )
  return { ...estimate, postState: found.rows[0]?.state ?? null }
}

export async function readIdea(
  pool: Pool,
  brandId: string,
  ideaId: string,
  aiPhotos = false,
): Promise<
  IdeaRow & {
    result: TrendResult | null
    make: MakeOption[]
    estimate: (EstimateRow & { postState: string | null }) | null
  }
> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<Row>(
      `select ${COLUMNS}, result from app.idea where brand_id = $1 and id = $2`,
      [brandId, ideaId],
    )
    const row = found.rows[0]
    if (!row) throw new AppError(404, 'not_found', 'There is nothing at this address.')
    // Reading what an agent wrote on its own is what takes it off "Needs you".
    if (row.source === 'weekly' && row.state === 'ready') {
      await client.query(
        'update app.idea set seen_at = now() where brand_id = $1 and id = $2 and seen_at is null',
        [brandId, ideaId],
      )
    }
    const result = row.result === null ? null : parseTrendResult(row.result)
    return {
      ...rowOf(row),
      result,
      make: makeOptionsOf(result, aiPhotos),
      estimate: await withPostState(client, brandId, await latestForIdea(client, brandId, ideaId)),
    }
  })
}

export async function saveIdea(
  pool: Pool,
  deps: Pick<JobsDeps, 'audit'>,
  brandId: string,
  actor: { userId: string },
  ideaId: string,
  saved: boolean,
): Promise<{ saved: boolean }> {
  return withBrand(pool, brandId, async (client) => {
    const updated = await client.query(
      'update app.idea set saved = $3 where brand_id = $1 and id = $2 returning id',
      [brandId, ideaId, saved],
    )
    if (updated.rows.length === 0) throw new AppError(404, 'not_found', 'There is nothing at this address.')
    await deps.audit.record(
      {
        action: saved ? 'idea.saved' : 'idea.unsaved',
        actor: actor.userId,
        brandId,
        subject: ideaId,
        outcome: 'success',
        detail: {},
      },
      client,
    )
    return { saved }
  })
}

// Starts one ask. The business must have at least one confirmed fact (what is written rests on facts), the month's
// allowance must not be spent, at most two asks may be at work, and the agent must be released.
// With no actor the weekly tick is asking (source 'weekly'): it is not counted against the customer's allowance, and
// everything else is checked the same way.
export async function askForIdeas(
  pool: Pool,
  deps: IdeaDeps,
  brandId: string,
  actor: { userId: string } | null,
  ask: IdeaAsk,
): Promise<{ ideaId: string }> {
  const source = actor ? 'customer' : 'weekly'
  return withBrand(pool, brandId, async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`idea:${brandId}`])
    const brand = await client.query<{ status: string; self_serve: boolean }>(
      'select status, self_serve from app.brand where id = $1',
      [brandId],
    )
    const status = brand.rows[0]?.status
    if (!status || status === 'closed' || status === 'offboarding') {
      throw new AppError(409, 'brand_not_active', 'This business is not active, so nothing can be asked for.')
    }
    await refuseIfStopped(client, brandId)
    const now = deps.now()
    // Ruling R249, for what a customer asks for too: a business that bought services and has none left running or
    // paid. One that never bought anything here is not affected.
    const lapsed = await client.query<{ lapsed: boolean }>(
      `select exists (select 1 from app.brand_service where brand_id = $1)
          and not exists (
            select 1 from app.brand_service
             where brand_id = $1 and state <> 'ended'
               and (period_end is null or period_end >= ($2::timestamptz at time zone 'Asia/Kolkata')::date)
          ) as lapsed`,
      [brandId, now],
    )
    if (lapsed.rows[0]!.lapsed) {
      throw new AppError(
        409,
        'month_ended',
        'Your paid month has ended, so nothing new can be written. Order your services again to carry on.',
      )
    }
    if (actor && (await usedThisMonth(client, brandId, now)) >= IDEAS_PER_MONTH) {
      throw new AppError(
        409,
        'idea_limit',
        `You have used all ${IDEAS_PER_MONTH} requests for this month. They start again on the 1st.`,
      )
    }
    const working = await client.query<{ n: number }>(
      "select count(*)::int as n from app.idea where brand_id = $1 and state = 'working'",
      [brandId],
    )
    if (working.rows[0]!.n >= IDEAS_AT_ONCE) {
      throw new AppError(409, 'idea_busy', 'Two requests are already being written. Wait for one to finish.')
    }
    const live = await client.query<{ id: string; model: string }>(
      'select id, model from app.agent_definition_version where live and agent = $1',
      [AGENT],
    )
    const pinned = live.rows[0]
    if (!pinned) throw new AppError(503, 'agent_unavailable', NOT_ON)
    const facts = await client.query(
      `select 1 from app.verified_fact where brand_id = $1 and status = 'active' limit 1`,
      [brandId],
    )
    let hasFact = facts.rows.length > 0
    // A self-serve business that finished its questionnaire before its answers became facts on finishing gets them
    // now (the same step, safe to repeat), so it is not refused for want of a step nobody runs for it.
    const selfServe = brand.rows[0]?.self_serve === true
    if (!hasFact && selfServe) {
      hasFact = (await confirmCustomerFacts(client, deps, { brandId, now })).confirmed > 0
    }
    if (!hasFact && selfServe) {
      throw new AppError(409, 'facts_needed', FACTS_FROM_QUESTIONNAIRE, { questionnaire: true })
    }
    if (!hasFact) {
      throw new AppError(
        409,
        'facts_needed',
        'Finish your business questionnaire first: what we write rests on the facts you confirm there.',
      )
    }
    const base = await buildBriefChoicesInput(client, brandId)
    const inserted = await client.query<{ id: string }>(
      `insert into app.idea (brand_id, kind, request, place, seconds, source) values ($1, $2, $3, $4, $5, $6) returning id`,
      [brandId, ask.kind, ask.brief, ask.place ?? null, ask.seconds ?? null, source],
    )
    const ideaId = inserted.rows[0]!.id
    const runId = await createRun(client, brandId, {
      agent: AGENT,
      definitionVersionId: pinned.id,
      startedByKind: actor ? 'user' : 'system',
      startedById: actor ? actor.userId : null,
    })
    await client.query('update app.idea set run_id = $3 where brand_id = $1 and id = $2', [
      brandId,
      ideaId,
      runId,
    ])
    const input = trendInputSchema.parse({
      today: now.toISOString().slice(0, 10),
      kind: ask.kind,
      request: ask.brief,
      place: ask.place ?? null,
      seconds: ask.seconds ?? null,
      brandName: base.brandName,
      profile: base.profile,
      facts: base.facts,
      rules: base.rules,
    })
    await createJob(client, deps, brandId, {
      runId,
      jobClass: 'production',
      input: trendJobInputSchema.parse({ ideaId, input }),
      expectedResultType: TREND_RESULT,
      agent: AGENT,
    })
    await deps.audit.record(
      {
        action: 'idea.asked',
        actor: actor ? actor.userId : null,
        brandId,
        subject: ideaId,
        outcome: 'success',
        detail: { kind: ask.kind, place: ask.place ?? null, seconds: ask.seconds ?? null },
      },
      client,
    )
    return { ideaId }
  })
}
