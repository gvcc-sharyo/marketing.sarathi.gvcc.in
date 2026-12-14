import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { shareBrandRow } from '../approvals/requests.ts'
import { AppError } from '../errors.ts'
import { startCopywriterWithin, refuseIfStopped, type ContentDeps, currentMondayIst } from './plan.ts'
import { type VersionState } from './states.ts'
import { moveState } from './versions.ts'

// Stopping, moving and writing again one slot of a weekly plan (Milestone 14, R44 to R47). Lock order: the brand row
// (shared), the slot's job control row, the slot, then its item and version (content rows), then the approval request
// and the audit chain, as a result that makes a post takes them (approvals/requests.ts).

export interface SlotActor {
  userId: string
}

interface SlotRow {
  id: string
  plan_id: string
  channel: string
  day: string
  theme: string
  topic: string
  state: string
  job_id: string | null
  content_item_id: string | null
  week_start: string
}

const notFound = () => new AppError(404, 'not_found', 'There is nothing at this address.')
const clashed = () =>
  new AppError(409, 'slot_clash', 'Another post about the same thing is already planned for that day.')

const SELECT = `select s.id, s.plan_id, s.channel, s.day::text as day, s.theme, s.topic, s.state, s.job_id,
                       s.content_item_id, p.week_start::text as week_start
                  from app.content_plan_slot s join app.content_plan p on p.brand_id = s.brand_id and p.id = s.plan_id
                 where s.brand_id = $1 and s.id = $2`

// The slot, locked (with its job's control row locked first, when it has one). Another brand's slot is a 404.
async function lockSlot(client: PoolClient, brandId: string, slotId: string): Promise<SlotRow> {
  await shareBrandRow(client, brandId)
  const peek = await client.query<{ job_id: string | null }>(
    'select job_id from app.content_plan_slot where brand_id = $1 and id = $2',
    [brandId, slotId],
  )
  if (!peek.rows[0]) throw notFound()
  if (peek.rows[0].job_id !== null)
    await client.query('select 1 from app.job_control where brand_id = $1 and job_id = $2 for update', [
      brandId,
      peek.rows[0].job_id,
    ])
  const found = await client.query<SlotRow>(`${SELECT} for update of s`, [brandId, slotId])
  if (!found.rows[0]) throw notFound()
  return found.rows[0]
}

const audit = (
  deps: Pick<ContentDeps, 'audit'>,
  client: PoolClient,
  action: string,
  brandId: string,
  actor: SlotActor,
  slotId: string,
  detail: Record<string, unknown>,
) =>
  deps.audit.record(
    { action, actor: actor.userId, brandId, subject: slotId, outcome: 'success', detail },
    client,
  )

const SENT: readonly VersionState[] = ['scheduled', 'publish_unknown', 'published', 'withdrawn']
const CLOSABLE: readonly VersionState[] = [
  'awaiting_approval',
  'approved',
  'check_failed',
  'in_checks',
  'draft',
]

// Stops the slot. Being written: its job is asked to stop and a result that still arrives finds the slot no longer
// waiting for it, so writes nothing. Waiting or approved: the post is closed (superseded, cause slot_stopped) and its
// approval request with it; a post that is scheduled or later is refused (R47).
export async function stopSlot(
  pool: Pool,
  deps: Pick<ContentDeps, 'audit'>,
  input: { brandId: string; slotId: string; actor: SlotActor },
): Promise<{ slotId: string; state: 'stopped' }> {
  const { brandId, slotId, actor } = input
  return withBrand(pool, brandId, async (client) => {
    const slot = await lockSlot(client, brandId, slotId)
    if (slot.state === 'stopped') throw new AppError(409, 'not_stoppable', 'This slot is already stopped.')
    let closed: string | null = null
    if (slot.content_item_id !== null) {
      const item = await client.query<{ current_version_id: string | null }>(
        'select current_version_id from app.content_item where brand_id = $1 and id = $2 for update',
        [brandId, slot.content_item_id],
      )
      const versionId = item.rows[0]?.current_version_id ?? null
      if (versionId !== null && slot.state === 'awaiting_approval') {
        const state = (
          await client.query<{ state: VersionState }>(
            'select state from app.content_version_state where content_version_id = $1 for update',
            [versionId],
          )
        ).rows[0]?.state
        if (state !== undefined && SENT.includes(state))
          throw new AppError(
            409,
            'already_sent',
            state === 'published'
              ? 'This post is marked as posted, so its slot cannot be stopped.'
              : 'This post has already been sent or scheduled, so its slot cannot be stopped.',
          )
        if (state !== undefined && CLOSABLE.includes(state)) {
          if (state === 'approved')
            await client.query(
              `insert into app.approval_invalidation (brand_id, approval_id, reason)
               select brand_id, id, 'slot_stopped' from app.approval
                where brand_id = $1 and content_version_id = $2 and decision = 'approved'`,
              [brandId, versionId],
            )
          await moveState(
            client,
            deps,
            versionId,
            'superseded',
            { kind: 'user', userId: actor.userId },
            'slot_stopped',
          )
          closed = versionId
        }
      }
    }
    if (slot.state === 'in_production' && slot.job_id !== null)
      await client.query(
        'update app.job_control set cancel_requested = true, updated_at = now() where brand_id = $1 and job_id = $2',
        [brandId, slot.job_id],
      )
    await client.query(
      `update app.content_plan_slot set state = 'stopped', reason = 'You stopped this slot.' where brand_id = $1 and id = $2`,
      [brandId, slotId],
    )
    await audit(deps, client, 'content.slot_stopped', brandId, actor, slotId, {
      from: slot.state,
      closedVersionId: closed,
    })
    return { slotId, state: 'stopped' as const }
  })
}

const istToday = (now: Date): string => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10)
const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

// Moves the slot to another day of its own week, not before today in India. Moving back is its own undo.
export async function moveSlot(
  pool: Pool,
  deps: Pick<ContentDeps, 'audit' | 'now'>,
  input: { brandId: string; slotId: string; day: string; actor: SlotActor },
): Promise<{ slotId: string; day: string }> {
  const { brandId, slotId, day, actor } = input
  return withBrand(pool, brandId, async (client) => {
    const slot = await lockSlot(client, brandId, slotId)
    if (slot.state === 'stopped')
      throw new AppError(409, 'slot_stopped', 'A stopped slot cannot be moved. Write it again first.')
    if (day < slot.week_start || day > addDays(slot.week_start, 6))
      throw new AppError(400, 'day_outside_week', "Pick a day of this slot's own week.")
    if (day < istToday(deps.now())) throw new AppError(400, 'day_in_past', 'That day has already passed.')
    if (day === slot.day) return { slotId, day }
    const clash = await client.query(
      `select 1 from app.content_plan_slot
        where brand_id = $1 and plan_id = $2 and channel = $3 and day = $4 and topic = $5 and id <> $6`,
      [brandId, slot.plan_id, slot.channel, day, slot.topic, slotId],
    )
    if (clash.rows.length > 0) throw clashed()
    try {
      await client.query('update app.content_plan_slot set day = $3 where brand_id = $1 and id = $2', [
        brandId,
        slotId,
        day,
      ])
    } catch (error) {
      // Another move took that day between our look and our write: the table's own rule says the same thing.
      if ((error as { code?: string }).code === '23505') throw clashed()
      throw error
    }
    await audit(deps, client, 'content.slot_moved', brandId, actor, slotId, { from: slot.day, to: day })
    return { slotId, day }
  })
}

// Starts the copywriter again on a stopped slot with no live job: from nothing, like a restart of a stuck slot.
export async function restartSlot(
  pool: Pool,
  deps: ContentDeps,
  input: { brandId: string; slotId: string; actor: SlotActor },
): Promise<{ slotId: string; state: 'in_production' }> {
  const { brandId, slotId, actor } = input
  return withBrand(pool, brandId, async (client) => {
    const slot = await lockSlot(client, brandId, slotId)
    if (slot.state !== 'stopped')
      throw new AppError(409, 'not_stopped', 'Only a stopped slot can be written again.')
    if (slot.week_start < currentMondayIst(deps.now()))
      throw new AppError(409, 'week_passed', 'That week has already passed.')
    if (slot.job_id !== null) {
      const live = await client.query(
        `select 1 from app.job_input i join app.job_control c on c.job_id = i.job_id
          where i.job_id = $1 and i.finished_at is null and c.dead_at is null and not c.cancel_requested`,
        [slot.job_id],
      )
      if (live.rows.length > 0)
        throw new AppError(409, 'slot_busy', 'A writer is still working on this slot.')
    }
    await refuseIfStopped(client, brandId)
    await client.query(
      `update app.content_plan_slot set attempt = 0, drafts = null, reason = null where brand_id = $1 and id = $2`,
      [brandId, slotId],
    )
    await startCopywriterWithin(client, deps, {
      brandId,
      slot: { id: slot.id, channel: slot.channel, day: slot.day, theme: slot.theme, topic: slot.topic },
      actor: { kind: 'user', userId: actor.userId },
      change: null,
    })
    await audit(deps, client, 'content.slot_restarted', brandId, actor, slotId, {})
    return { slotId, state: 'in_production' as const }
  })
}
