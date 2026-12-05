import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import { grantFor } from '../access/permissions.ts'
import type { RouteTable } from '../access/routes.ts'
import { readToday } from '../content/today.ts'
import { inputOf, validate } from '../validate.ts'

export interface ContentTodayRouteDeps {
  pool: Pool
  now: () => Date
}

const params = z.strictObject({ brandId: z.uuid() })

// Registered before the routes with an item in the path: /content/today is not an item.
export function registerContentTodayRoutes(table: RouteTable, deps: ContentTodayRouteDeps): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/content/today',
    access: { kind: 'permission', permission: 'approve_content' },
    summary:
      'What waits for the person: one card per post waiting or needing a decision, with the counts for Today',
    handlers: [
      validate({ params }),
      async (_req, res) => {
        inputOf<{ params: z.infer<typeof params> }>(res)
        const { brandId, actor } = brandContextOf(res)
        res.json(
          await withBrand(deps.pool, brandId, (client) =>
            readToday(client, {
              brandId,
              now: deps.now(),
              // A strategy brief is decided by the platform owner alone.
              seesBriefs: Boolean(grantFor(actor, 'onboard_brand')),
            }),
          ),
        )
      },
    ],
  })
}
