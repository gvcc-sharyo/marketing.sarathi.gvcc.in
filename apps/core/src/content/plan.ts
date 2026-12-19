import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { agentFilesHash, withBrand, type Pool, type PoolClient } from '@mkt/db'
import {
  copywriterInputSchema,
  creativeDirectorInputSchema,
  planWeek,
  respectPauseDates,
  type BodyBlock,
  type CopywriterInput,
  type PlanSlot,
  type PostVariant,
  type StrategyBrief,
} from '@mkt/shared'
import { shareBrandRow } from '../approvals/requests.ts'
import { AppError } from '../errors.ts'
import { activePhotos } from '../photos/library.ts'
import { pausedPlatforms, platformOfChannel } from './paused-services.ts'
import { createJob, createRun, type JobsDeps } from '../jobs/service.ts'
import { buildBriefChoicesInput } from '../onboarding/brief-choices.ts'
import { clip } from '../onboarding/input-text.ts'

// The Agency Head (Phase 3 design 5.1 to 5.3): plain code, not an agent. From the brand's approved strategy brief it
// plans one week of posts, once, and starts a copywriter job for each. The copywriter's and the Creative Director's
// results are applied in plan-results.ts.

export const COPYWRITER_AGENT = 'copywriter'
export const CREATIVE_DIRECTOR_AGENT = 'creative_director'
export const COPYWRITER_RESULT_TYPE = 'copywriter.v1'
export const CREATIVE_DIRECTOR_RESULT_TYPE = 'creative_director.v1'

// A slot is written again at most twice: three tries in all.
export const REWRITE_LIMIT = 2

export type ContentDeps = Pick<JobsDeps, 'queue' | 'backlogLimit' | 'audit' | 'now'>

// Who plans: a person pressing the button, or the weekly tick.
export type PlanActor = { kind: 'user'; userId: string } | { kind: 'system' }

export interface PlannedWeek {
  planId: string
  slots: number
  alreadyPlanned: boolean
  // How many stuck slots of an existing plan were written again (the owner planning the week once more).
  restarted: number
  // Plain words when two posts of one channel, day and topic became one; null otherwise (R50).
  planNote: string | null
}

// The slot as the core keeps it, as far as a job needs it.
export interface SlotToWrite extends PlanSlot {
  id: string
}

// What the owner asked for, or what went wrong, for the next try.
export interface Change {
  comment: string
  previous: string
}

const COMMENT_MAX = 2000
const PREVIOUS_MAX = 30000
const VOICE_MAX = 2000

// ---- The brief, read back ----

// The two sections of an approved strategy brief that planning follows (strategyBriefPayload in @mkt/shared writes
// them): the content themes with their topics, and "channel: N a week" lines. A version holds only its body, so the
// plan is read back from it; the structured brief is not kept anywhere else.
const THEMES_HEADING = 'Content themes'
const CADENCE_HEADING = 'Plan: posts per week'
const CADENCE_LINE = /^(.+): (\d+) a week$/

export function briefPlanOf(payload: {
  body?: readonly BodyBlock[]
}): Pick<StrategyBrief, 'cadence' | 'themes'> {
  const themes: StrategyBrief['themes'] = []
  const cadence: StrategyBrief['cadence'] = []
  let section = ''
  for (const block of payload.body ?? []) {
    if (block.type === 'heading' && block.level === 2) {
      section = block.text
    } else if (block.type === 'heading' && block.level === 3 && section === THEMES_HEADING) {
      themes.push({ name: block.text, why: '', topics: [] })
    } else if (block.type === 'list' && section === THEMES_HEADING) {
      themes.at(-1)?.topics.push(...block.items)
    } else if (block.type === 'list' && section === CADENCE_HEADING) {
      for (const item of block.items) {
        const found = CADENCE_LINE.exec(item)
        if (found) cadence.push({ channel: found[1]!, postsPerWeek: Number(found[2]) })
      }
    }
  }
  if (cadence.length === 0 || themes.length === 0 || themes.some((theme) => theme.topics.length === 0)) {
    throw new AppError(409, 'no_brief', 'The approved brief holds no weekly plan to follow.')
  }
  return { cadence, themes }
}

// ---- Planning ----

const isoDay = (date: Date): string => date.toISOString().slice(0, 10)

// The Monday of the week that holds this moment in India (UTC+5:30), as YYYY-MM-DD.
const IST_OFFSET_MS = 5.5 * 3_600_000
const DAY_MS = 86_400_000
export function currentMondayIst(now: Date): string {
  const today = new Date(Math.floor((now.getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS)
  const sinceMonday = (today.getUTCDay() + 6) % 7
  return isoDay(new Date(today.getTime() - sinceMonday * DAY_MS))
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const COUNT_WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six']

// The sentence for slots of one channel, day and topic that the unique index of the plan makes one (R50), or null
// when the week has none. Pure: the planner is unchanged, this only reports.
export function duplicatesNote(slots: readonly PlanSlot[]): string | null {
  const groups = new Map<string, { slot: PlanSlot; n: number }>()
  for (const slot of slots) {
    const key = JSON.stringify([slot.channel, slot.day, slot.topic])
    const found = groups.get(key)
    if (found) found.n += 1
    else groups.set(key, { slot, n: 1 })
  }
  const sentences = [...groups.values()]
    .filter((group) => group.n > 1)
    .map(({ slot, n }) => {
      const weekday = WEEKDAYS[new Date(`${slot.day}T00:00:00Z`).getUTCDay()] ?? slot.day
      return `${COUNT_WORDS[n] ?? String(n)} posts about ${slot.topic} on ${weekday} were made one.`
    })
  return sentences.length === 0 ? null : sentences.join(' ')
}

const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

// The slots of a week with the brand's pause-date rules kept (R95): the planner itself knows no rules, so this is the
// code check after it. Notes are plain sentences about each move, omission or rule that could not be read.
export async function keepPauseDates(
  client: PoolClient,
  brandId: string,
  weekStart: string,
  slots: PlanSlot[],
): Promise<{ slots: PlanSlot[]; notes: string[] }> {
  const rules = await client.query<{ text: string }>(
    `select text from app.safety_rule where brand_id = $1 and kind = 'pause_dates' and active order by confirmed_at, id`,
    [brandId],
  )
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  return respectPauseDates(
    slots,
    week,
    rules.rows.map((r) => r.text),
  )
}

// The slots the approved brief calls for in a week, or null when there is no approved brief (or it holds no plan).
export async function briefSlotsOf(
  client: PoolClient,
  brandId: string,
  weekStart: string,
): Promise<PlanSlot[] | null> {
  const brief = await client.query<{ payload_canonical: string }>(
    `select v.payload_canonical
       from app.content_item i
       join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
       join app.content_version_state s on s.content_version_id = v.id
      where i.brand_id = $1 and i.kind = 'strategy_brief' and s.state = 'approved'`,
    [brandId],
  )
  if (!brief.rows[0]) return null
  try {
    const planned = planWeek(briefPlanOf(JSON.parse(brief.rows[0].payload_canonical)), weekStart)
    return (await keepPauseDates(client, brandId, weekStart, planned)).slots
  } catch {
    return null
  }
}

// The plan (cadence and themes) of the brand's approved strategy brief; 409 no_brief when there is none.
export async function approvedBriefPlan(
  client: PoolClient,
  brandId: string,
): Promise<Pick<StrategyBrief, 'cadence' | 'themes'>> {
  const brief = await client.query<{ payload_canonical: string }>(
    `select v.payload_canonical
       from app.content_item i
       join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
       join app.content_version_state s on s.content_version_id = v.id
      where i.brand_id = $1 and i.kind = 'strategy_brief' and s.state = 'approved'`,
    [brandId],
  )
  if (!brief.rows[0]) throw new AppError(409, 'no_brief', 'The strategy brief is not approved yet.')
  return briefPlanOf(JSON.parse(brief.rows[0].payload_canonical))
}

export async function planWeekFor(
  pool: Pool,
  deps: ContentDeps,
  input: { brandId: string; weekStart: string; actor: PlanActor },
): Promise<PlannedWeek> {
  // A week that does not start on a Monday is refused before anything is read.
  try {
    planWeek({ cadence: [], themes: [] }, input.weekStart)
  } catch {
    throw new AppError(400, 'week_start_invalid', 'A week starts on a Monday. Pick a Monday.')
  }
  // The current week may still be planned; an earlier one has started and passed.
  if (input.weekStart < currentMondayIst(deps.now())) {
    throw new AppError(400, 'week_start_invalid', 'That week has already started.')
  }
  return withBrand(pool, input.brandId, (client) => planWeekWithin(client, deps, input))
}

async function planWeekWithin(
  client: PoolClient,
  deps: ContentDeps,
  input: { brandId: string; weekStart: string; actor: PlanActor },
): Promise<PlannedWeek> {
  const { brandId, weekStart, actor } = input
  await shareBrandRow(client, brandId)
  const status = await client.query<{ status: string }>(
    'select status::text as status from app.brand where id = $1',
    [brandId],
  )
  // A brand still onboarding may be planned (its approved brief is what ends onboarding); one that is paused,
  // being offboarded or closed may not.
  if (['closed', 'paused', 'offboarding'].includes(status.rows[0]?.status ?? '')) {
    throw new AppError(409, 'brand_not_active', 'This brand is not active.')
  }
  const existing = await existingPlan(client, brandId, weekStart)
  if (existing) {
    // Only a person pressing the button writes a stuck slot again; the weekly tick never does.
    const restarted =
      actor.kind === 'user' ? await restartStuckSlots(client, deps, { ...input, existing }) : 0
    return { ...existing, alreadyPlanned: true, restarted, planNote: null }
  }

  await refuseIfStopped(client, brandId)
  const live = await client.query<{ agent: string }>(
    'select agent from app.agent_definition_version where live and agent = any($1::text[])',
    [[COPYWRITER_AGENT, CREATIVE_DIRECTOR_AGENT]],
  )
  if (live.rows.length < 2) {
    throw new AppError(503, 'agent_unavailable', 'The writing agents are not released yet.')
  }
  const brief = await client.query<{ payload_canonical: string }>(
    `select v.payload_canonical
       from app.content_item i
       join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
       join app.content_version_state s on s.content_version_id = v.id
      where i.brand_id = $1 and i.kind = 'strategy_brief' and s.state = 'approved'`,
    [brandId],
  )
  if (!brief.rows[0]) {
    throw new AppError(409, 'no_brief', 'The strategy brief is not approved yet.')
  }
  const raw = planWeek(briefPlanOf(JSON.parse(brief.rows[0].payload_canonical)), weekStart)
  const kept = await keepPauseDates(client, brandId, weekStart, raw)
  // A service the customer has paused gets no new post: its channels are left out of the week.
  const paused = await pausedPlatforms(client, brandId)
  const slots = kept.slots.filter((slot) => {
    const platform = platformOfChannel(slot.channel)
    return platform === null || !paused.has(platform)
  })
  if (slots.length === 0 && kept.slots.length > 0) {
    throw new AppError(
      409,
      'services_paused',
      'Every channel in this week\'s plan belongs to a service you have paused, so no post was planned.',
    )
  }
  if (slots.length === 0) {
    throw new AppError(
      409,
      'week_paused',
      'Every working day of that week is paused by your pause rules, so no post was planned.',
    )
  }
  await postInputBase(client, brandId, isoDay(deps.now())) // refuses a brand with no fact in force

  const made = await client.query<{ id: string }>(
    `insert into app.content_plan (brand_id, week_start, created_by_kind, created_by_id)
     values ($1, $2, $3::app.actor_kind, $4) on conflict (brand_id, week_start) do nothing returning id`,
    [brandId, weekStart, actor.kind, actor.kind === 'user' ? actor.userId : null],
  )
  const planId = made.rows[0]?.id
  if (planId === undefined) {
    // Another call planned this week between our look and our insert.
    const other = await existingPlan(client, brandId, weekStart)
    if (!other) throw new AppError(409, 'plan_conflict', 'The week is being planned. Try again.')
    return { ...other, alreadyPlanned: true, restarted: 0, planNote: null }
  }
  let started = 0
  for (const slot of slots) {
    const row = await client.query<{ id: string }>(
      `insert into app.content_plan_slot (brand_id, plan_id, channel, day, theme, topic, state)
       values ($1, $2, $3, $4, $5, $6, 'planned') on conflict do nothing returning id`,
      [brandId, planId, slot.channel, slot.day, slot.theme, slot.topic],
    )
    if (!row.rows[0]) continue
    await startCopywriterWithin(client, deps, {
      brandId,
      slot: { id: row.rows[0].id, ...slot },
      actor,
      change: null,
    })
    started += 1
  }
  await deps.audit.record(
    {
      action: 'content.week_planned',
      actor: actor.kind === 'user' ? actor.userId : null,
      ...(actor.kind === 'system' ? { actorKind: 'system' as const } : {}),
      brandId,
      subject: planId,
      outcome: 'success',
      detail: { planId, weekStart, slots: started },
    },
    client,
  )
  return {
    planId,
    slots: started,
    alreadyPlanned: false,
    restarted: 0,
    planNote: [duplicatesNote(slots), ...kept.notes].filter((n) => n !== null).join(' ') || null,
  }
}

export async function refuseIfStopped(client: PoolClient, brandId: string): Promise<void> {
  const stopped = await client.query(
    `select 1 from app.kill_switch where brand_id = $1 and active and scope = 'brand' limit 1`,
    [brandId],
  )
  if (stopped.rows.length > 0) {
    throw new AppError(409, 'brand_stopped', 'Everything is stopped for this brand.')
  }
}

// The owner plans a week that is already planned: each slot that needs a decision, or is "in production" with a
// writer that died or was cancelled, is written again from nothing (attempt 0, no change request). The others are
// left as they are. Returns how many were started.
async function restartStuckSlots(
  client: PoolClient,
  deps: ContentDeps,
  input: { brandId: string; actor: PlanActor; existing: { planId: string } },
): Promise<number> {
  const { brandId } = input
  const stuck = await client.query<SlotToWrite>(
    `select s.id, s.channel, s.day::text as day, s.theme, s.topic
       from app.content_plan_slot s
       left join app.job_control c on c.brand_id = s.brand_id and c.job_id = s.job_id
      where s.brand_id = $1 and s.plan_id = $2
        and (s.state = 'needs_decision'
             or (s.state = 'in_production' and (c.dead_at is not null or c.cancel_requested)))
      order by s.day, s.channel, s.topic
        for update of s`,
    [brandId, input.existing.planId],
  )
  if (stuck.rows.length === 0) return 0
  await refuseIfStopped(client, brandId)
  for (const slot of stuck.rows) {
    await client.query(
      `update app.content_plan_slot set attempt = 0, drafts = null, reason = null where brand_id = $1 and id = $2`,
      [brandId, slot.id],
    )
    await startCopywriterWithin(client, deps, { brandId, slot, actor: input.actor, change: null })
  }
  await deps.audit.record(
    {
      action: 'content.week_restarted',
      actor: input.actor.kind === 'user' ? input.actor.userId : null,
      brandId,
      subject: input.existing.planId,
      outcome: 'success',
      detail: { planId: input.existing.planId, restarted: stuck.rows.length },
    },
    client,
  )
  return stuck.rows.length
}

async function existingPlan(
  client: PoolClient,
  brandId: string,
  weekStart: string,
): Promise<{ planId: string; slots: number } | null> {
  const found = await client.query<{ id: string; slots: number }>(
    `select p.id, (select count(*)::int from app.content_plan_slot s where s.brand_id = p.brand_id and s.plan_id = p.id) as slots
       from app.content_plan p where p.brand_id = $1 and p.week_start = $2`,
    [brandId, weekStart],
  )
  const row = found.rows[0]
  return row ? { planId: row.id, slots: row.slots } : null
}

// ---- The jobs ----

// What both agents read besides the slot. The voice is the brand's tone of voice from its profile (when one is
// known); the owner's good and bad examples are not stored anywhere yet, so none are sent.
async function postInputBase(client: PoolClient, brandId: string, today: string) {
  const facts = await client.query(
    `select 1 from app.verified_fact where brand_id = $1 and status = 'active' limit 1`,
    [brandId],
  )
  if (facts.rows.length === 0) {
    throw new AppError(409, 'facts_needed', 'Confirm at least one fact first: the posts rest on facts.')
  }
  const base = await buildBriefChoicesInput(client, brandId)
  const tone = base.profile.find((item) => item.key === 'tone_of_voice' && item.status !== 'unknown')
  // The photos the post may be built on: ids, products and descriptions only (no bytes). None: no key at all.
  const library = await activePhotos(client, brandId)
  return {
    ...(library.length === 0
      ? {}
      : { photos: library.map((photo) => ({ id: photo.id, subject: photo.subject, alt: photo.alt })) }),
    today,
    brandName: base.brandName,
    profile: base.profile,
    facts: base.facts,
    rules: base.rules,
    voice: tone ? clip(tone.value, VOICE_MAX) : null,
    examples: [] as { kind: 'good' | 'bad'; text: string }[],
  }
}

// The released copywriter must be the files this build carries: otherwise the worker would refuse every job it is
// given (agent_files_mismatch) and the job would die in the dead-letter. Refused up front, in plain words, before
// anything is written. A build without the agent files (no folder) cannot tell, and does not refuse.
const COPYWRITER_FILES = fileURLToPath(new URL('../../../../agents/copywriter/', import.meta.url))
let copywriterFilesHash: string | null | undefined
function onDiskCopywriterHash(): string | null {
  if (copywriterFilesHash === undefined) {
    try {
      copywriterFilesHash = existsSync(COPYWRITER_FILES) ? agentFilesHash(COPYWRITER_FILES) : null
    } catch {
      copywriterFilesHash = null
    }
  }
  return copywriterFilesHash
}
export const AGENT_NOT_RELEASED = 'The writer is being updated. Try again after the owner releases it.'

// Refuses (409 agent_not_released) when the released copywriter is not the one these files carry.
export async function assertCopywriterReleased(client: PoolClient): Promise<void> {
  try {
    await liveDefinition(client, COPYWRITER_AGENT)
  } catch (error) {
    // No release at all is another matter (agent_unavailable), handled where the job is started.
    if (!(error instanceof AppError) || error.code !== 'agent_not_released') return
    throw error
  }
}

const liveDefinition = async (client: PoolClient, agent: string): Promise<string> => {
  const live = await client.query<{ id: string; files_hash: string }>(
    'select id, files_hash from app.agent_definition_version where live and agent = $1',
    [agent],
  )
  if (!live.rows[0]) {
    throw new AppError(503, 'agent_unavailable', 'The writing agents are not released yet.')
  }
  if (agent === COPYWRITER_AGENT) {
    const onDisk = onDiskCopywriterHash()
    if (onDisk !== null && onDisk !== live.rows[0].files_hash)
      throw new AppError(409, 'agent_not_released', AGENT_NOT_RELEASED)
  }
  return live.rows[0].id
}

// Starts a copywriter job for the slot: its own run, a production job, and the slot "in production". Inside the
// caller's brand transaction; every refusal comes before anything is written. A start that finishes admitted work
// (a rewrite) is not refused for a backlog.
export async function startCopywriterWithin(
  client: PoolClient,
  deps: ContentDeps,
  input: { brandId: string; slot: SlotToWrite; actor: PlanActor; change: Change | null; rewrite?: boolean },
): Promise<{ runId: string; jobId: string }> {
  const definitionId = await liveDefinition(client, COPYWRITER_AGENT)
  const jobInput: CopywriterInput = copywriterInputSchema.parse({
    ...(await postInputBase(client, input.brandId, isoDay(deps.now()))),
    slot: {
      channel: input.slot.channel,
      day: input.slot.day,
      theme: input.slot.theme,
      topic: input.slot.topic,
    },
    change: input.change,
  })
  const runId = await createRun(client, input.brandId, {
    agent: COPYWRITER_AGENT,
    definitionVersionId: definitionId,
    startedByKind: input.actor.kind,
    startedById: input.actor.kind === 'user' ? input.actor.userId : null,
  })
  const jobId = await createJob(
    client,
    deps,
    input.brandId,
    {
      runId,
      jobClass: 'production',
      input: jobInput,
      expectedResultType: COPYWRITER_RESULT_TYPE,
      agent: COPYWRITER_AGENT,
    },
    { backpressure: input.rewrite !== true },
  )
  await client.query(
    `update app.content_plan_slot set state = 'in_production', job_id = $3, reason = null
      where brand_id = $1 and id = $2`,
    [input.brandId, input.slot.id, jobId],
  )
  return { runId, jobId }
}

// Starts the Creative Director on the variants that passed the checks, from the copywriter job's input (the same
// facts, rules, voice and examples).
export async function startCreativeDirectorWithin(
  client: PoolClient,
  deps: ContentDeps,
  input: {
    brandId: string
    slotId: string
    copywriterInput: CopywriterInput
    variants: PostVariant[]
  },
): Promise<{ runId: string; jobId: string }> {
  const definitionId = await liveDefinition(client, CREATIVE_DIRECTOR_AGENT)
  const from = input.copywriterInput
  const jobInput = creativeDirectorInputSchema.parse({
    today: from.today,
    brandName: from.brandName,
    slot: from.slot,
    facts: from.facts,
    rules: from.rules,
    voice: from.voice,
    examples: from.examples,
    variants: input.variants,
  })
  const runId = await createRun(client, input.brandId, {
    agent: CREATIVE_DIRECTOR_AGENT,
    definitionVersionId: definitionId,
    startedByKind: 'system',
    startedById: null,
  })
  const jobId = await createJob(
    client,
    deps,
    input.brandId,
    {
      runId,
      jobClass: 'production',
      input: jobInput,
      expectedResultType: CREATIVE_DIRECTOR_RESULT_TYPE,
      agent: CREATIVE_DIRECTOR_AGENT,
    },
    { backpressure: false },
  )
  await client.query(`update app.content_plan_slot set job_id = $3 where brand_id = $1 and id = $2`, [
    input.brandId,
    input.slotId,
    jobId,
  ])
  return { runId, jobId }
}

export const commentOf = (text: string): string => clip(text.trim(), COMMENT_MAX) ?? 'Write it again.'
export const previousOf = (variants: readonly PostVariant[]): string =>
  // Variants that share their words (a picture-only change) show them once.
  clip([...new Set(variants.map((variant) => variant.caption))].join('\n\n'), PREVIOUS_MAX) ?? '-'
