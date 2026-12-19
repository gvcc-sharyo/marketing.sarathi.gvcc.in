import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

// A customer pauses one service and starts it again. Pausing stops new work for it (no new post is planned for its
// channels); what is already made, approved or paid for stays as it is. The AI content credit is not a service
// that works, so it has nothing to pause.
const PAUSABLE = ['seo', 'geo', 'aeo', 'meta', 'google', 'linkedin', 'x'] as const
const params = z.strictObject({ brandId: z.uuid(), key: z.enum(PAUSABLE) })

export function registerServicePauseRoutes(table: RouteTable, deps: { pool: Pool; audit: AuditSink }): void {
  for (const action of ['pause', 'resume'] as const) {
    table.add({
      method: 'post',
      path: `/brands/:brandId/services/:key/${action}`,
      access: { kind: 'permission', permission: 'use_kill_switch' },
      summary:
        action === 'pause'
          ? 'Pause one service: no new work is started for it'
          : 'Start a paused service again',
      handlers: [
        validate({ params }),
        async (_req, res) => {
          const { brandId } = brandContextOf(res)
          const key = inputOf<{ params: z.infer<typeof params> }>(res).params.key
          const result = await withBrand(deps.pool, brandId, async (client) => {
            const found = await client.query<{ state: string }>(
              'select state from app.brand_service where brand_id = $1 and service_key = $2 for update',
              [brandId, key],
            )
            const state = found.rows[0]?.state
            if (!state) throw new AppError(404, 'not_found', 'This service is not part of your order.')
            const from = action === 'pause' ? 'working' : 'paused'
            const to = action === 'pause' ? 'paused' : 'working'
            if (state === to) return { changed: false, state }
            if (state !== from) {
              throw new AppError(
                409,
                'wrong_state',
                action === 'pause'
                  ? 'A service can be paused once it is working.'
                  : 'This service is not paused.',
              )
            }
            await client.query(
              'update app.brand_service set state = $3 where brand_id = $1 and service_key = $2',
              [brandId, key, to],
            )
            await deps.audit.record(
              {
                action: action === 'pause' ? 'service.paused' : 'service.resumed',
                actor: principalOf(res).userId,
                brandId,
                subject: brandId,
                outcome: 'success',
                detail: { service: key },
              },
              client,
            )
            return { changed: true, state: to }
          })
          res.json({ state: result.state, changed: result.changed })
        },
      ],
    })
  }
}
