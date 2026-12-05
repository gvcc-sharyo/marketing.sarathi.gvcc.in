import type { Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { moveSlot, restartSlot, stopSlot } from '../content/slots.ts'
import type { JobsDeps } from '../jobs/service.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

export interface ContentSlotsRouteDeps {
  pool: Pool
  audit: AuditSink
  now: () => Date
  // Needed only to write a slot again.
  jobs?: JobsDeps
}

const params = z.strictObject({ brandId: z.uuid(), slotId: z.uuid() })
const empty = z.strictObject({})
const moveBody = z.strictObject({ day: z.iso.date() })

// Registered before the routes with an item in the path.
export function registerContentSlotsRoutes(table: RouteTable, deps: ContentSlotsRouteDeps): void {
  const base = '/brands/:brandId/content/slots/:slotId'
  const target = (res: Parameters<typeof brandContextOf>[0]) => ({
    brandId: brandContextOf(res).brandId,
    actor: { userId: principalOf(res).userId },
  })

  table.add({
    method: 'post',
    path: `${base}/stop`,
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      'Stop a slot of the weekly plan: a post waiting or approved is closed; refused once it is scheduled',
    handlers: [
      validate({ params, body: empty }),
      async (_req, res) => {
        const { params: p } = inputOf<{ params: z.infer<typeof params> }>(res)
        res.json(await stopSlot(deps.pool, deps, { ...target(res), slotId: p.slotId }))
      },
    ],
  })

  table.add({
    method: 'post',
    path: `${base}/move`,
    access: { kind: 'permission', permission: 'approve_content' },
    summary: 'Move a slot to another day of its own week (not before today in India time)',
    handlers: [
      validate({ params, body: moveBody }),
      async (_req, res) => {
        const { params: p, body } = inputOf<{
          params: z.infer<typeof params>
          body: z.infer<typeof moveBody>
        }>(res)
        res.json(
          await moveSlot(
            deps.pool,
            { audit: deps.audit, now: deps.now },
            { ...target(res), slotId: p.slotId, day: body.day },
          ),
        )
      },
    ],
  })

  const { jobs } = deps
  if (jobs) {
    table.add({
      method: 'post',
      path: `${base}/restart`,
      access: { kind: 'permission', permission: 'onboard_brand' },
      summary: 'Write a stopped slot again (the platform owner only: it spends model money)',
      handlers: [
        validate({ params, body: empty }),
        async (_req, res) => {
          const { params: p } = inputOf<{ params: z.infer<typeof params> }>(res)
          res.json(await restartSlot(deps.pool, jobs, { ...target(res), slotId: p.slotId }))
        },
      ],
    })
  }
}
