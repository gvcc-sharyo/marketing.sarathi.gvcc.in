import type { Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { readAnswers } from '../aeo/service.ts'
import { validate } from '../validate.ts'

const brandParams = z.strictObject({ brandId: z.uuid() })

// Answers for AI search. Anyone who may read a business's content reads the month's items and the things to do; the
// items themselves are decided like any other content (approve, reject, ask for changes) from the approval inbox.
// Nothing here writes: the monthly tick starts a month's run, and nothing is started by hand.
export function registerAeoRoutes(table: RouteTable, deps: { pool: Pool }): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/answers',
    access: { kind: 'permission', permission: 'view_content' },
    summary:
      'Read this month’s answers for AI search, the things to do by hand and the questions about missing facts',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json(await readAnswers(deps.pool, brandContextOf(res).brandId))
      },
    ],
  })
}
