import { withBrand, type Pool } from '@mkt/db'
import { PLATFORM_NAMES, type Platform } from '@mkt/shared'

// What the core reads of a connection (plan task 10): the table `app.connection` only, never the secrets schema, so a
// reply cannot hold a token. Revoked connections are history and are not listed.
export interface ConnectionView {
  id: string
  platform: Platform
  channelName: string
  status: 'connected' | 'needs_reconnect'
  live: boolean
  accountName: string
  expiresAt: string | null
  mode: 'real' | 'standin'
}

export async function listConnections(pool: Pool, brandId: string): Promise<ConnectionView[]> {
  const found = await withBrand(pool, brandId, (client) =>
    client.query<{
      id: string
      platform: Platform
      status: 'connected' | 'needs_reconnect'
      live: boolean
      account_name: string
      expires_at: Date | null
      mode: 'real' | 'standin'
    }>(
      `select id, platform, status, live, account_name, expires_at, mode from app.connection
       where brand_id = $1 and status <> 'revoked' order by platform`,
      [brandId],
    ),
  )
  return found.rows.map((r) => ({
    id: r.id,
    platform: r.platform,
    channelName: PLATFORM_NAMES[r.platform],
    status: r.status,
    live: r.live,
    accountName: r.account_name,
    expiresAt: r.expires_at === null ? null : r.expires_at.toISOString(),
    mode: r.mode,
  }))
}

export async function connectionOf(
  pool: Pool,
  brandId: string,
  connectionId: string,
): Promise<{
  id: string
  platform: Platform
  status: string
  mode: 'real' | 'standin'
  live: boolean
} | null> {
  const found = await withBrand(pool, brandId, (client) =>
    client.query<{ id: string; platform: Platform; status: string; mode: 'real' | 'standin'; live: boolean }>(
      'select id, platform, status, mode, live from app.connection where id = $1 and brand_id = $2',
      [connectionId, brandId],
    ),
  )
  return found.rows[0] ?? null
}
