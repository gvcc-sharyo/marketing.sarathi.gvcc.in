import { WRITER_CANCELLED } from './plan-results.ts'

const WRITER_STOPPED = 'The writer stopped before it finished. Plan the week again.'

export type SlotView =
  | 'planned'
  | 'in_production'
  | 'awaiting_approval'
  | 'approved'
  | 'posted'
  | 'needs_decision'
  | 'stopped'
  | 'held'
  | 'rejected'

export interface SlotRow {
  id: string
  plan_id: string
  channel: string
  day: string
  theme: string
  topic: string
  state: string
  reason: string | null
  content_item_id: string | null
  version_state: string | null
  dead: boolean | null
  cancelled: boolean | null
  held: boolean | null
}

// What the screen shows. The pipeline writes planned, in_production, awaiting_approval, needs_decision and stopped
// to a slot; nothing writes the owner's decision back, so it is read from the item's current version, and a writer
// that died is read from its job (there is no hook when a job dies).
export function viewOf(row: SlotRow): { state: SlotView; reason: string | null } {
  // The post's own state speaks only while the slot stands on that post: a slot being written again after "ask for
  // changes" (its item's current version is the closed one) says what the writers are doing.
  switch (row.state === 'awaiting_approval' ? row.version_state : null) {
    case 'approved':
    case 'scheduled':
    case 'publish_unknown':
      return { state: 'approved', reason: null }
    // The owner posted it by hand (R167).
    case 'published':
      return { state: 'posted', reason: null }
    case 'rejected':
      return { state: 'rejected', reason: null }
    case 'invalidated':
      return {
        state: 'needs_decision',
        reason:
          'A fact this post relied on has changed, so it can no longer be approved. Plan the week again.',
      }
    case 'withdrawn':
      return { state: 'needs_decision', reason: 'This post was taken down.' }
  }
  if (row.state === 'in_production' && row.dead === true) {
    return { state: 'needs_decision', reason: WRITER_STOPPED }
  }
  if (row.state === 'in_production' && row.cancelled === true) {
    return { state: 'needs_decision', reason: `${WRITER_CANCELLED} Plan the week again.` }
  }
  // A job born held by a kill switch (or held by one set since) waits; the screen says why.
  if (row.state === 'in_production' && row.held === true) {
    return { state: 'held', reason: 'Stopped by the kill switch.' }
  }
  return { state: row.state as SlotView, reason: row.reason }
}

// The slots a plan read joins with their post and job, as viewOf reads them.
export const SLOT_VIEW_SQL = `select s.id, s.plan_id, s.channel, s.day::text as day, s.theme, s.topic, s.state, s.reason,
                      s.content_item_id, vs.state::text as version_state, (c.dead_at is not null) as dead, c.cancel_requested as cancelled, c.held
                 from app.content_plan_slot s
                 left join app.content_item i on i.brand_id = s.brand_id and i.id = s.content_item_id
                 left join app.content_version_state vs
                   on vs.brand_id = i.brand_id and vs.content_version_id = i.current_version_id
                 left join app.job_control c on c.brand_id = s.brand_id and c.job_id = s.job_id`

// Views in which a slot is no longer live (R95): the owner stopped it, its writer failed or was cancelled, a fact it
// relied on changed, the post was taken down, or the owner turned it down. Nothing is being written, nothing waits
// for a decision about it and nothing is approved or sent.
const NOT_LIVE: readonly SlotView[] = ['stopped', 'needs_decision', 'rejected']

// A week may be planned again when it has slots and none is live.
export const isReplannable = (rows: readonly SlotRow[]): boolean =>
  rows.length > 0 && rows.every((row) => NOT_LIVE.includes(viewOf(row).state))
