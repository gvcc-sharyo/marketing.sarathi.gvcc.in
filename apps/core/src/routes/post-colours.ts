import { withBrand, type Pool } from '@mkt/db'
import { coloursProblem, type PostColours } from '@mkt/shared'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

export interface PostColoursRouteDeps {
  pool: Pool
  audit: AuditSink
}

const params = z.strictObject({ brandId: z.uuid() })
// Three values; the core's own check (coloursProblem) says in plain words what is wrong with them.
const colours = z.strictObject({
  background: z.string().max(20),
  text: z.string().max(20),
  accent: z.string().max(20),
})
const body = z.strictObject({ colours: colours.nullable() })

// The colours of the pictures made for a brand's posts (R40): set by the owner or a brand admin, null for the standard
// colours.
export function registerPostColoursRoutes(table: RouteTable, deps: PostColoursRouteDeps): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/post-colours',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary: "The colours of the brand's post pictures; null means the standard colours",
    handlers: [
      validate({ params }),
      async (_req, res) => {
        const brandId = brandContextOf(res).brandId
        const found = await withBrand(deps.pool, brandId, (client) =>
          client.query<{ post_colours: PostColours | null }>(
            'select post_colours from app.brand where id = $1',
            [brandId],
          ),
        )
        res.json({ colours: found.rows[0]?.post_colours ?? null })
      },
    ],
  })

  table.add({
    method: 'put',
    path: '/brands/:brandId/post-colours',
    access: { kind: 'permission', permission: 'edit_profile' },
    summary:
      "Set the colours of the brand's post pictures (text must read on the background), or null to reset them",
    handlers: [
      validate({ params, body }),
      async (_req, res) => {
        const { body: input } = inputOf<{ body: z.infer<typeof body> }>(res)
        const brandId = brandContextOf(res).brandId
        if (input.colours !== null) {
          const problem = coloursProblem(input.colours)
          if (problem !== null) throw new AppError(400, 'colours_refused', problem)
        }
        const set = await withBrand(deps.pool, brandId, async (client) => {
          const before = await client.query<{ post_colours: PostColours | null }>(
            'select post_colours from app.brand where id = $1 for update',
            [brandId],
          )
          await client.query('update app.brand set post_colours = $2::jsonb where id = $1', [
            brandId,
            input.colours === null ? null : JSON.stringify(input.colours),
          ])
          await deps.audit.record(
            {
              action: 'brand.post_colours_set',
              actor: principalOf(res).userId,
              subject: brandId,
              brandId,
              outcome: 'success',
              detail: { from: before.rows[0]?.post_colours ?? null, to: input.colours },
            },
            client,
          )
          return input.colours
        })
        res.json({ colours: set })
      },
    ],
  })
}
