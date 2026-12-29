import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { replanWeek } from '@mkt/shared'
import { shareBrandRow } from '../approvals/requests.ts'
import { AppError } from '../errors.ts'
import {
  approvedBriefPlan,
  currentMondayIst,
  duplicatesNote,
  keepPauseDates,
  refuseIfStopped,
  startCopywriterWithin,
  COPYWRITER_AGENT,
  CREATIVE_DIRECTOR_AGENT,
  type ContentDeps,
} from './plan.ts'
import { SLOT_VIEW_SQL, isReplannable, viewOf, type SlotRow } from './slot-view.ts'

// Planning a week again (R95 to R101): the week has a plan and every slot of it is stopped (or has no live writer or
// post). New slots are asked of the planner from the approved brief, skipping every topic the week already tried; the
// old slots stay as history. Lock order: the brand row (shared), then the plan's slots (as restartStuckSlots; the plan row itself is not lockable by the app role).

export interface ReplannedWeek {
  planId: string
  slots: number
  replanned: true
  planNote: string | null
}

export async function replanWeekFor(
  pool: Pool,
  deps: ContentDeps,
  input: { brandId: string; weekStart: string; actor: { kind: 'user'; userId: string } },
): Promise<ReplannedWeek> {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input.weekStart) ||
    new Date(`${input.weekStart}T00:00:00Z`).getUTCDay() !== 1
  )
    throw new AppError(400, 'week_start_invalid', 'A week starts on a Monday. Pick a Monday.')
  if (input.weekStart < currentMondayIst(deps.now()))
    throw new AppError(400, 'week_start_invalid', 'That week has already started.')
  return withBrand(pool, input.brandId, (client) => replanWithin(client, deps, input))
}

const notReplannable = () =>
  new AppError(
    409,
    'not_replannable',
    'Some posts of this week are still being written, waiting for you, approved or sent. Stop them first.',
  )

async function replanWithin(
  client: PoolClient,
  deps: ContentDeps,
  input: { brandId: string; weekStart: string; actor: { kind: 'user'; userId: string } },
): Promise<ReplannedWeek> {
  const { brandId, weekStart, actor } = input
  await shareBrandRow(client, brandId)
  const status = await client.query<{ status: string }>(
    'select status::text as status from app.brand where id = $1',
    [brandId],
  )
  if (['closed', 'paused', 'offboarding'].includes(status.rows[0]?.status ?? '')) {
    throw new AppError(409, 'brand_not_active', 'This brand is not active.')
  }
  await refuseIfStopped(client, brandId)
  const brief = await approvedBriefPlan(client, brandId)
  const live = await client.query<{ agent: string }>(
    'select agent from app.agent_definition_version where live and agent = any($1::text[])',
    [[COPYWRITER_AGENT, CREATIVE_DIRECTOR_AGENT]],
  )
  if (live.rows.length < 2) {
    throw new AppError(503, 'agent_unavailable', 'The writing agents are not released yet.')
  }

  const plan = await client.query<{ id: string }>(
    'select id from app.content_plan where brand_id = $1 and week_start = $2',
    [brandId, weekStart],
  )
  const planId = plan.rows[0]?.id
  if (planId === undefined) throw notReplannable()
  // The slots are locked first (the app role may not lock the plan row): two presses at once queue here. The slots are
  // then read in a statement of their own, so the second press sees the slots the first one made and finds them live.
  await client.query(
    'select 1 from app.content_plan_slot where brand_id = $1 and plan_id = $2 order by id for update',
    [brandId, planId],
  )
  const slots = await client.query<SlotRow & { topic: string }>(
    `${SLOT_VIEW_SQL} where s.brand_id = $1 and s.plan_id = $2 order by s.day, s.channel, s.topic`,
    [brandId, planId],
  )
  if (!isReplannable(slots.rows)) throw notReplannable()

  const tried = slots.rows.map((slot) => slot.topic)
  const asked = replanWeek(brief, weekStart, tried)
  if (asked.length === 0) {
    throw new AppError(
      409,
      'no_new_topics',
      'Every topic of your brief has already been tried and stopped for this week. Change the brief to add topics.',
    )
  }
  const kept = await keepPauseDates(client, brandId, weekStart, asked)
  if (kept.slots.length === 0) {
    throw new AppError(
      409,
      'week_paused',
      'Every working day of that week is paused by your pause rules, so no post was planned.',
    )
  }

  let started = 0
  for (const slot of kept.slots) {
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
  if (started === 0) throw new AppError(409, 'no_new_topics', 'No new post could be planned for this week.')
  // The posts these replace stop here, so that no count of the week includes both.
  await client.query(
    `update app.content_plan_slot set state = 'stopped', reason = 'Replaced when the week was planned again.'
      where brand_id = $1 and id = any($2::uuid[])`,
    [brandId, slots.rows.filter((slot) => viewOf(slot).state === 'needs_decision').map((slot) => slot.id)],
  )
  await deps.audit.record(
    {
      action: 'content.week_replanned',
      actor: actor.userId,
      brandId,
      subject: planId,
      outcome: 'success',
      detail: {
        planId,
        weekStart,
        slots: started,
        replan: true,
        note: 'Planned again after every slot of the week was stopped',
        stoppedBefore: tried.length,
      },
    },
    client,
  )
  const note = [duplicatesNote(kept.slots), ...kept.notes].filter((n) => n !== null).join(' ')
  return { planId, slots: started, replanned: true, planNote: note || null }
}
