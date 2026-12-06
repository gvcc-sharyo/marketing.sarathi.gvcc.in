import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { comingMondayIst } from '../content/plan-due.ts'
import { briefSlotsOf, currentMondayIst, duplicatesNote, planWeekFor } from '../content/plan.ts'
import { replanWeekFor } from '../content/replan.ts'
import { SLOT_VIEW_SQL, isReplannable, viewOf, type SlotRow } from '../content/slot-view.ts'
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

  if (jobs) {
    table.add({
      method: 'post',
      path: '/brands/:brandId/content/plan/replan',
      access: { kind: 'permission', permission: 'onboard_brand' },
      summary:
        'Plan a week again when every slot of it is stopped: new slots on topics not yet tried, from the facts and rules in force now; the stopped slots stay as history; refused (409) while any slot is live',
      handlers: [
        validate({ params: brandParams, body: planBody }),
        async (_req, res) => {
          const { body } = inputOf<{ body: z.infer<typeof planBody> }>(res)
          const brandId = brandContextOf(res).brandId
          res.json(
            await replanWeekFor(deps.pool, jobs, {
              brandId,
              weekStart: body.weekStart ?? currentMondayIst(jobs.now()),
              actor: { kind: 'user', userId: principalOf(res).userId },
            }),
          )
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
              `${SLOT_VIEW_SQL}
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
                // Every slot is stopped or has no live writer or post, and the week has not passed.
                canReplan:
                  plan.week_start >= currentMondayIst(jobs?.now() ?? new Date()) &&
                  isReplannable(slots.rows.filter((slot) => slot.plan_id === plan.id)),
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
