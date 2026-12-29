import type { Pool } from '@mkt/db'
import { ideaAskSchema } from '@mkt/shared'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { askForIdeas, listIdeas, readIdea, saveIdea, type IdeaDeps } from '../ideas/service.ts'
import { inputOf, validate } from '../validate.ts'

const brandParams = z.strictObject({ brandId: z.uuid() })
const ideaParams = z.strictObject({ brandId: z.uuid(), ideaId: z.uuid() })
const savedBody = z.strictObject({ saved: z.boolean() })

// Ideas and scripts. Anyone who may read a business's content reads what was asked for and written; those who may
// approve content ask (a viewer reads only) and save.
export function registerIdeaRoutes(
  table: RouteTable,
  deps: IdeaDeps & { pool: Pool; aiPhotos?: boolean },
): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/ideas',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'List what was asked of the trend agent, with this month’s allowance',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json(await listIdeas(deps.pool, brandContextOf(res).brandId, deps.now()))
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId/ideas/:ideaId',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'Read one ask and what was written',
    handlers: [
      validate({ params: ideaParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof ideaParams> }>(res)
        res.json(
          await readIdea(deps.pool, brandContextOf(res).brandId, params.ideaId, deps.aiPhotos === true),
        )
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/ideas',
    access: { kind: 'permission', permission: 'approve_content' },
    summary: 'Ask the trend agent for ideas, a video script, a picture post or ad words',
    handlers: [
      validate({ params: brandParams, body: ideaAskSchema }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof ideaAskSchema> }>(res)
        const started = await askForIdeas(
          deps.pool,
          deps,
          brandContextOf(res).brandId,
          { userId: principalOf(res).userId },
          body,
        )
        res.status(201).json(started)
      },
    ],
  })

  table.add({
    method: 'put',
    path: '/brands/:brandId/ideas/:ideaId/saved',
    access: { kind: 'permission', permission: 'approve_content' },
    summary: 'Save an ask to find it again, or take it off the saved list',
    handlers: [
      validate({ params: ideaParams, body: savedBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof ideaParams>
          body: z.infer<typeof savedBody>
        }>(res)
        res.json(
          await saveIdea(
            deps.pool,
            deps,
            brandContextOf(res).brandId,
            { userId: principalOf(res).userId },
            params.ideaId,
            body.saved,
          ),
        )
      },
    ],
  })
}
