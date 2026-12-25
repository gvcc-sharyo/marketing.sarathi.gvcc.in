import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { AppError } from '../errors.ts'
import { monthBounds } from '../spending/ledger.ts'
import { limitsFor } from '../spending/limits.ts'
import { inputOf, validate } from '../validate.ts'

const params = z.strictObject({ brandId: z.uuid(), platform: z.enum(['meta', 'google', 'linkedin', 'x']) })
const DAY_MS = 86_400_000
const IST_MS = 5.5 * 3_600_000

export interface CampaignDetail {
  platform: string
  capInr: number
  spentInrMicros: string
  // Every day of this month so far (India time), with what the ads spent that day.
  perDay: Array<{ day: string; inrMicros: string }>
  monthEnds: string
}

// One platform's ads this month: its cap, what has been spent and when. Reach and visits arrive with the ads
// themselves; until an ad runs there is nothing to read, and none are made up.
export async function campaignDetail(
  pool: Pool,
  brandId: string,
  platform: string,
  now: Date,
): Promise<CampaignDetail> {
  return withBrand(pool, brandId, async (client) => {
    const limits = await limitsFor(client, brandId)
    const ad = limits?.ads.find((a) => a.platform === platform)
    if (!ad) throw new AppError(404, 'not_found', 'There is nothing at this address.')
    const { from, to } = monthBounds(now)
    const rows = await client.query<{ day: string; micros: string }>(
      `select to_char((at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as day,
              sum(amount_inr_micros)::text as micros
         from app.spend_entry
        where brand_id = $1 and kind = 'ads' and source = $2 and at >= $3 and at < $4
        group by 1`,
      [brandId, platform, from, to],
    )
    const byDay = new Map(rows.rows.map((r) => [r.day, BigInt(r.micros)]))
    const today = Math.floor((now.getTime() + IST_MS) / DAY_MS)
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).getTime() / DAY_MS
    const perDay: CampaignDetail['perDay'] = []
    let spent = 0n
    for (let d = Math.min(first, today); d <= today; d += 1) {
      const key = new Date(d * DAY_MS).toISOString().slice(0, 10)
      const micros = byDay.get(key) ?? 0n
      spent += micros
      perDay.push({ day: key, inrMicros: micros.toString() })
    }
    return {
      platform,
      capInr: ad.limitInr,
      spentInrMicros: spent.toString(),
      perDay,
      monthEnds: new Date(to.getTime() - DAY_MS).toISOString().slice(0, 10),
    }
  })
}

export function registerCampaignDetailRoutes(table: RouteTable, deps: { pool: Pool; now: () => Date }): void {
  table.add({
    method: 'get',
    path: '/brands/:brandId/campaigns/:platform',
    access: { kind: 'permission', permission: 'approve_budgets' },
    summary: 'One platform’s ads this month: its cap, what was spent and on which days',
    handlers: [
      validate({ params }),
      async (_req, res) => {
        const { params: p } = inputOf<{ params: z.infer<typeof params> }>(res)
        res.json(await campaignDetail(deps.pool, brandContextOf(res).brandId, p.platform, deps.now()))
      },
    ],
  })
}
