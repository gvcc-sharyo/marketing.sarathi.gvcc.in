import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { comingMondayIst } from '../content/plan-due.ts'
import { briefSlotsOf, duplicatesNote, planWeekFor } from '../content/plan.ts'
import { WRITER_CANCELLED } from '../content/plan-results.ts'
import type { JobsDeps } from '../jobs/service.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

export interface ContentPlanRouteDeps {
  pool: Pool
  audit: AuditSink
  // Present only with the work engine; planning starts jobs, so without it that route is not declared.
  jobs?: JobsDeps
}

const brandParams = z.strictObject({ brandId: z.uuid() })
// A real calendar date; whether it is a Monday is the planner's to refuse (400 week_start_invalid).
const planBody = z.strictObject({ weekStart: z.iso.date().optional() })
const autoPlanBody = z.strictObject({ enabled: z.boolean() })

const WEEKS_SHOWN = 8
const WRITER_STOPPED = 'The writer stopped before it finished. Plan the week again.'

export type SlotView =
  | 'planned'
  | 'in_production'
  | 'awaiting_approval'
  | 'approved'
  | 'needs_decision'
  | 'stopped'
  | 'held'
  | 'rejected'

interface SlotRow {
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
    case 'published':
    case 'publish_unknown':
      return { state: 'approved', reason: null }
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

export function registerContentPlanRoutes(table: RouteTable, deps: ContentPlanRouteDeps): void {
  const { jobs } = deps
  if (jobs) {
    table.add({
      method: 'post',
      path: '/brands/:brandId/content/plan',
      access: { kind: 'permission', permission: 'onboard_brand' },
      summary:
        'Plan a week of posts from the approved strategy brief (the coming Monday in India time unless a Monday is given); planning the same week again changes nothing',
      handlers: [
        validate({ params: brandParams, body: planBody }),
        async (_req, res) => {
          const { body } = inputOf<{ body: z.infer<typeof planBody> }>(res)
          const brandId = brandContextOf(res).brandId
          const planned = await planWeekFor(deps.pool, jobs, {
            brandId,
            weekStart: body.weekStart ?? comingMondayIst(jobs.now()),
            actor: { kind: 'user', userId: principalOf(res).userId },
          })
          // A week planned by hand answers whatever the weekly tick last said it could not do.
          await withBrand(deps.pool, brandId, (client) =>
            client.query(
              'update app.brand set auto_plan_note = null where id = $1 and auto_plan_note is not null',
              [brandId],
            ),
          )
          res.json(planned)
        },
      ],
    })
  }

  table.add({
    method: 'get',
    path: '/brands/:brandId/content/plan',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The last eight weekly plans of a brand, newest first, with each slot and where it stands',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const brandId = brandContextOf(res).brandId
        res.json(
          await withBrand(deps.pool, brandId, async (client) => {
            const brand = await client.query<{ auto_plan: boolean; auto_plan_note: string | null }>(
              'select auto_plan, auto_plan_note from app.brand where id = $1',
              [brandId],
            )
            const plans = await client.query<{ id: string; week_start: string }>(
              `select id, week_start::text as week_start from app.content_plan
                where brand_id = $1 order by week_start desc limit $2`,
              [brandId, WEEKS_SHOWN],
            )
            const slots = await client.query<SlotRow>(
              `select s.id, s.plan_id, s.channel, s.day::text as day, s.theme, s.topic, s.state, s.reason,
                      s.content_item_id, vs.state::text as version_state, (c.dead_at is not null) as dead, c.cancel_requested as cancelled, c.held
                 from app.content_plan_slot s
                 left join app.content_item i on i.brand_id = s.brand_id and i.id = s.content_item_id
                 left join app.content_version_state vs
                   on vs.brand_id = i.brand_id and vs.content_version_id = i.current_version_id
                 left join app.job_control c on c.brand_id = s.brand_id and c.job_id = s.job_id
                where s.brand_id = $1 and s.plan_id = any($2::uuid[])
                order by s.day, s.channel, s.topic`,
              [brandId, plans.rows.map((p) => p.id)],
            )
            // Two posts of one day and topic that the plan made one: read from what the brief calls for against
            // what was stored (the planner and the tables are unchanged).
            const notes = new Map<string, string | null>()
            for (const plan of plans.rows) {
              const stored = slots.rows.filter((slot) => slot.plan_id === plan.id).length
              const expected = await briefSlotsOf(client, brandId, plan.week_start)
              notes.set(
                plan.id,
                expected !== null && expected.length > stored ? duplicatesNote(expected) : null,
              )
            }
            return {
              autoPlan: brand.rows[0]?.auto_plan ?? false,
              autoPlanNote: brand.rows[0]?.auto_plan_note ?? null,
              plans: plans.rows.map((plan) => ({
                id: plan.id,
                weekStart: plan.week_start,
                planNote: notes.get(plan.id) ?? null,
                slots: slots.rows
                  .filter((slot) => slot.plan_id === plan.id)
                  .map((slot) => ({
                    id: slot.id,
                    channel: slot.channel,
                    day: slot.day,
                    theme: slot.theme,
                    topic: slot.topic,
                    ...viewOf(slot),
                    itemId: slot.content_item_id,
                  })),
              })),
            }
          }),
        )
      },
    ],
  })

  table.add({
    method: 'put',
    path: '/brands/:brandId/content/auto-plan',
    access: { kind: 'permission', permission: 'onboard_brand' },
    summary: 'Switch on or off planning every week by itself for a brand; audited',
    handlers: [
      validate({ params: brandParams, body: autoPlanBody }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof autoPlanBody> }>(res)
        const brandId = brandContextOf(res).brandId
        await withBrand(deps.pool, brandId, async (client) => {
          await client.query('update app.brand set auto_plan = $2, auto_plan_note = null where id = $1', [
            brandId,
            body.enabled,
          ])
          await deps.audit.record(
            {
              action: 'content.auto_plan_set',
              actor: principalOf(res).userId,
              brandId,
              subject: brandId,
              outcome: 'success',
              detail: { enabled: body.enabled },
            },
            client,
          )
        })
        res.json({ autoPlan: body.enabled })
      },
    ],
  })
}
