import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import type { RouteTable } from '../access/routes.ts'
import { AppError } from '../errors.ts'
import { readMediaAddress } from '../publishing/media.ts'
import { validate } from '../validate.ts'

export interface MediaRouteDeps {
  pool: Pool
  secret: string
  now: () => Date
}

const params = z.strictObject({ token: z.string().min(1).max(400) })

// A prepared picture at an unguessable address that stops working after 15 minutes (plan O12). No session: the
// address is the credential. Every failure is the same 404, so a guess learns nothing.
export function registerMediaRoutes(table: RouteTable, deps: MediaRouteDeps): void {
  table.add({
    method: 'get',
    path: '/media/:token',
    access: { kind: 'public' },
    summary:
      'A prepared post picture, by an expiring unguessable address (used only by the real Instagram backend)',
    handlers: [
      validate({ params }),
      async (req, res) => {
        const found = readMediaAddress(String(req.params.token), deps.secret, deps.now())
        if (found === null) throw new AppError(404, 'not_found', 'Not found.')
        const row = await withBrand(deps.pool, found.brandId, (client) =>
          client.query<{ bytes: Buffer; mime: string }>(
            'select bytes, mime from app.post_media where brand_id = $1 and sha256 = $2',
            [found.brandId, found.sha256],
          ),
        )
        const media = row.rows[0]
        if (media === undefined) throw new AppError(404, 'not_found', 'Not found.')
        res.setHeader('content-type', media.mime)
        res.setHeader('x-content-type-options', 'nosniff')
        res.setHeader('cache-control', 'private, max-age=60')
        res.send(media.bytes)
      },
    ],
  })
}
