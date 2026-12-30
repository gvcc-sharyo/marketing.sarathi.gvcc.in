import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { principalOf } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import { PLATFORM_KEYS, selectionSchema } from '../payments/pricing.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

// Connected accounts (docs/mockups/c-connect.html). Nothing is sent to a platform yet, so "connected" means the
// customer has told us which account is theirs for each platform they bought. The platforms come from their latest
// paid order; the details are theirs to add, change and remove.

const brandParams = z.strictObject({ brandId: z.uuid() })
const platformParams = z.strictObject({ brandId: z.uuid(), platform: z.enum(PLATFORM_KEYS) })
const web = z
  .string()
  .trim()
  .max(300)
  .refine((v) => /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(v), 'The address must start with https://')
// Either GVCC's own account is used (nothing to give), or the customer gives their own account's details.
const linkBody = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('gvcc') }),
  z.strictObject({
    mode: z.literal('own'),
    handle: z.string().trim().min(1).max(200),
    url: web.nullable().optional(),
    adAccount: z.string().trim().max(200).nullable().optional(),
  }),
])

const capBody = z.strictObject({ adCapInr: z.number().int().min(0).max(100_000_000) })

interface LinkRow {
  platform: string
  mode: 'gvcc' | 'own'
  handle: string | null
  url: string | null
  ad_account: string | null
  added_at: Date
  updated_at: Date
}

// What the customer chose on their latest paid order for services, or null when they have not paid for one. A credit
// top up is an order too and chooses nothing.
export async function boughtSelection(
  client: PoolClient,
  brandId: string,
): Promise<z.infer<typeof selectionSchema> | null> {
  const order = await client.query<{ selection: unknown }>(
    `select selection from app.checkout_order where brand_id = $1 and state = 'paid' and kind = 'services'
      order by paid_at desc, id desc limit 1`,
    [brandId],
  )
  const parsed = selectionSchema.safeParse(order.rows[0]?.selection)
  return parsed.success ? parsed.data : null
}

// The platforms on the customer's latest paid order, in the order they were chosen.
export async function boughtPlatforms(
  client: PoolClient,
  brandId: string,
): Promise<z.infer<typeof selectionSchema>['platforms']> {
  return (await boughtSelection(client, brandId))?.platforms ?? []
}

export function registerAccountRoutes(table: RouteTable, deps: { pool: Pool; audit: AuditSink }): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/accounts',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The platforms the customer bought and, for each, the account details they gave',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const brandId = brandContextOf(res).brandId
        res.json(
          await withBrand(deps.pool, brandId, async (client) => {
            const platforms = await boughtPlatforms(client, brandId)
            const links = await client.query<LinkRow>(
              'select platform, mode, handle, url, ad_account, added_at, updated_at from app.account_link where brand_id = $1',
              [brandId],
            )
            const byPlatform = new Map(links.rows.map((l) => [l.platform, l]))
            // The cap the customer set since ordering, where there is one, wins over the one chosen when ordering.
            const caps = await client.query<{ platform: string; monthly_cap_inr: number }>(
              'select platform, monthly_cap_inr from app.ad_cap where brand_id = $1',
              [brandId],
            )
            const capOf = new Map(caps.rows.map((c) => [c.platform, c.monthly_cap_inr]))
            return {
              platforms: platforms.map((p) => {
                const l = byPlatform.get(p.key)
                return {
                  platform: p.key,
                  organic: p.organic,
                  paid: p.paid,
                  adCapInr: capOf.get(p.key) ?? p.adCapInr ?? null,
                  link: l
                    ? {
                        mode: l.mode,
                        handle: l.handle,
                        url: l.url,
                        adAccount: l.ad_account,
                        addedAt: l.added_at.toISOString(),
                      }
                    : null,
                }
              }),
            }
          }),
        )
      },
    ],
  })

  table.add({
    method: 'put',
    path: '/brands/:brandId/accounts/:platform',
    access: { kind: 'permission', permission: 'connect_accounts' },
    summary: 'Give or change the account details for a platform the customer bought',
    handlers: [
      validate({ params: platformParams, body: linkBody }),
      async (_req, res) => {
        const brandId = brandContextOf(res).brandId
        const { params, body } = inputOf<{
          params: z.infer<typeof platformParams>
          body: z.infer<typeof linkBody>
        }>(res)
        const actor = principalOf(res).userId
        await withBrand(deps.pool, brandId, async (client) => {
          const bought = await boughtPlatforms(client, brandId)
          if (!bought.some((p) => p.key === params.platform)) {
            throw new AppError(409, 'not_bought', 'This platform is not part of your order.')
          }
          const own = body.mode === 'own' ? body : null
          await client.query(
            `insert into app.account_link (brand_id, platform, mode, handle, url, ad_account, added_by)
             values ($1, $2, $3, $4, $5, $6, $7)
             on conflict (brand_id, platform)
             do update set mode = excluded.mode, handle = excluded.handle, url = excluded.url,
                           ad_account = excluded.ad_account, added_by = excluded.added_by, updated_at = now()`,
            [
              brandId,
              params.platform,
              body.mode,
              own?.handle ?? null,
              own?.url ?? null,
              own?.adAccount ?? null,
              actor,
            ],
          )
          await deps.audit.record(
            {
              action: 'account.linked',
              actor,
              brandId,
              subject: params.platform,
              outcome: 'success',
              detail: { platform: params.platform, mode: body.mode },
            },
            client,
          )
        })
        res.json({ platform: params.platform })
      },
    ],
  })

  table.add({
    method: 'put',
    path: '/brands/:brandId/accounts/:platform/cap',
    access: { kind: 'permission', permission: 'connect_accounts' },
    summary: 'Set the most that may be spent on ads on a platform in a month',
    handlers: [
      validate({ params: platformParams, body: capBody }),
      async (_req, res) => {
        const brandId = brandContextOf(res).brandId
        const { params, body } = inputOf<{
          params: z.infer<typeof platformParams>
          body: z.infer<typeof capBody>
        }>(res)
        const actor = principalOf(res).userId
        await withBrand(deps.pool, brandId, async (client) => {
          const bought = await boughtPlatforms(client, brandId)
          const mine = bought.find((p) => p.key === params.platform)
          if (!mine) throw new AppError(409, 'not_bought', 'This platform is not part of your order.')
          if (!mine.paid) throw new AppError(409, 'no_ads', 'You did not buy paid ads on this platform.')
          const before = await client.query<{ monthly_cap_inr: number }>(
            'select monthly_cap_inr from app.ad_cap where brand_id = $1 and platform = $2',
            [brandId, params.platform],
          )
          await client.query(
            `insert into app.ad_cap (brand_id, platform, monthly_cap_inr, set_by)
             values ($1, $2, $3, $4)
             on conflict (brand_id, platform)
             do update set monthly_cap_inr = excluded.monthly_cap_inr, set_by = excluded.set_by, updated_at = now()`,
            [brandId, params.platform, body.adCapInr, actor],
          )
          await deps.audit.record(
            {
              action: 'ad_cap.set',
              actor,
              brandId,
              subject: params.platform,
              outcome: 'success',
              detail: {
                platform: params.platform,
                from: before.rows[0]?.monthly_cap_inr ?? mine.adCapInr ?? null,
                to: body.adCapInr,
              },
            },
            client,
          )
        })
        res.json({ platform: params.platform })
      },
    ],
  })

  table.add({
    method: 'delete',
    path: '/brands/:brandId/accounts/:platform',
    access: { kind: 'permission', permission: 'connect_accounts' },
    summary: 'Remove the account details for a platform (disconnect)',
    handlers: [
      validate({ params: platformParams }),
      async (_req, res) => {
        const brandId = brandContextOf(res).brandId
        const { params } = inputOf<{ params: z.infer<typeof platformParams> }>(res)
        const actor = principalOf(res).userId
        await withBrand(deps.pool, brandId, async (client) => {
          const gone = await client.query(
            'delete from app.account_link where brand_id = $1 and platform = $2',
            [brandId, params.platform],
          )
          if (gone.rowCount === 0) throw new AppError(404, 'not_found', 'There is nothing at this address.')
          await deps.audit.record(
            {
              action: 'account.removed',
              actor,
              brandId,
              subject: params.platform,
              outcome: 'success',
              detail: { platform: params.platform },
            },
            client,
          )
        })
        res.json({ platform: params.platform })
      },
    ],
  })
}
