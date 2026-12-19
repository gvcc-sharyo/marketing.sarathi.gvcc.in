import type { PoolClient } from '@mkt/db'
import { boughtSelection } from './accounts.ts'

// What a self-serve customer's Home adds to the common figures: the limit they set for AI content and ads, and the
// platforms they bought but have not told us the account for yet.
export interface CustomerHome {
  // Whole rupees chosen when ordering (the AI content cap plus each paid platform's monthly ad cap, as changed since),
  // and what has been used against it. Null when nothing that costs extra was bought.
  limit: { limitInr: number; usedInrMicros: string } | null
  notConnected: string[]
}

export async function customerHome(client: PoolClient, brandId: string): Promise<CustomerHome> {
  const selection = await boughtSelection(client, brandId)
  if (!selection) return { limit: null, notConnected: [] }
  const caps = await client.query<{ platform: string; monthly_cap_inr: number }>(
    'select platform, monthly_cap_inr from app.ad_cap where brand_id = $1',
    [brandId],
  )
  const capOf = new Map(caps.rows.map((c) => [c.platform, c.monthly_cap_inr]))
  const links = await client.query<{ platform: string }>(
    'select platform from app.account_link where brand_id = $1',
    [brandId],
  )
  const linked = new Set(links.rows.map((l) => l.platform))
  const ads = selection.platforms
    .filter((p) => p.paid)
    .reduce((sum, p) => sum + (capOf.get(p.key) ?? p.adCapInr ?? 0), 0)
  const ai = selection.content === 'own' ? 0 : (selection.aiCapInr ?? 0)
  const total = ads + ai
  return {
    // Nothing on the platform spends against it yet (no AI tool or ad is run), so nothing has been used.
    limit: total > 0 ? { limitInr: total, usedInrMicros: '0' } : null,
    notConnected: selection.platforms.filter((p) => !linked.has(p.key)).map((p) => p.key),
  }
}
