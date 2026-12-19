import type { PoolClient } from '@mkt/db'

// The platform a planned channel belongs to: Instagram and Facebook are bought together as Meta. A channel nobody
// can place belongs to no platform, so pausing a platform never touches it.
export function platformOfChannel(channel: string): string | null {
  const c = channel.trim().toLowerCase()
  if (['instagram', 'facebook', 'meta'].includes(c)) return 'meta'
  if (c === 'linkedin') return 'linkedin'
  if (['x', 'twitter'].includes(c)) return 'x'
  if (['google', 'google business', 'google business profile'].includes(c)) return 'google'
  return null
}

// The platforms whose service the customer has paused: no new post is planned for their channels.
export async function pausedPlatforms(client: PoolClient, brandId: string): Promise<Set<string>> {
  const { rows } = await client.query<{ service_key: string }>(
    `select service_key from app.brand_service
      where brand_id = $1 and state = 'paused' and service_key in ('meta', 'google', 'linkedin', 'x')`,
    [brandId],
  )
  return new Set(rows.map((r) => r.service_key))
}
