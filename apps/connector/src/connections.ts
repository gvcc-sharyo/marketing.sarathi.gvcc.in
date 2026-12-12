import { createHash, randomBytes } from 'node:crypto'
import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { hasAdapter, type AdapterPlatform } from '@mkt/shared'
import type { ChannelBackend } from './adapters/types.ts'
import type { ConnectorConfig } from './config.ts'
import { errorName, type Log } from './logger.ts'
import type { TokenStore, Tokens } from './token-store.ts'

// Connect, renew and revoke (plan task 8). The connection service creates connections; the core only reads them and
// changes their state. A tokens never leaves this module in a reply.

export class ConnectError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'ConnectError'
    this.code = code
  }
}

export interface ConnectionDeps {
  pool: Pool
  config: Pick<ConnectorConfig, 'allowStandIn' | 'publicOrigin'>
  tokens: TokenStore
  backendOf: (mode: 'real' | 'standin', platform: AdapterPlatform) => ChannelBackend
  now: () => Date
  log: Log
}

export const STATE_MINUTES = 10
// A token is renewed this long before it stops working.
export const REFRESH_AHEAD_MINUTES = 10
const MINUTE = 60_000

const hashOf = (state: string): Buffer => createHash('sha256').update(state).digest()
const challengeOf = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url')
const BAD_STATE = new ConnectError('bad_state', 'This connection attempt is not valid any more. Start again.')

const refreshAfterOf = (tokens: Tokens): Date | null =>
  tokens.expiresAt === null ? null : new Date(Date.parse(tokens.expiresAt) - REFRESH_AHEAD_MINUTES * MINUTE)

export interface ConnectedResult {
  connectionId: string
  brandId: string
  platform: AdapterPlatform
  accountName: string
}

export function createConnections(deps: ConnectionDeps) {
  const { pool, tokens: store } = deps

  async function startConnect(input: {
    brandId: string
    platform: AdapterPlatform
    userId: string
    redirectUri: string
    mode?: 'real' | 'standin'
  }): Promise<{ authorizeUrl: string }> {
    const mode = input.mode ?? 'real'
    if (!hasAdapter(input.platform))
      throw new ConnectError('no_adapter', 'This channel cannot be connected yet.')
    if (mode === 'standin' && !deps.config.allowStandIn)
      throw new ConnectError('not_allowed', 'Test connections are not allowed here.')
    // The platform sends the person back here with a code: only to the platform's own address (the core's origin).
    if (new URL(input.redirectUri).origin !== deps.config.publicOrigin)
      throw new ConnectError('bad_redirect', 'That return address is not allowed.')
    const backend = deps.backendOf(mode, input.platform)
    const state = `${input.brandId}.${randomBytes(24).toString('base64url')}`
    const verifier = randomBytes(32).toString('base64url')
    await withBrand(pool, input.brandId, async (client) => {
      const hash = hashOf(state)
      const sealed = await store.seal(
        client,
        input.brandId,
        `connect:${input.brandId}:${hash.toString('hex')}`,
        JSON.stringify({ verifier, mode, redirectUri: input.redirectUri }),
      )
      await client.query(
        `insert into secrets.connect_attempt (state_hash, brand_id, user_id, platform, verifier_ct, expires_at)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          hash,
          input.brandId,
          input.userId,
          input.platform,
          Buffer.concat([sealed.nonce, sealed.ciphertext]),
          new Date(deps.now().getTime() + STATE_MINUTES * MINUTE),
        ],
      )
    })
    return {
      authorizeUrl: backend.authorizeUrl({
        state,
        codeChallenge: challengeOf(verifier),
        redirectUri: input.redirectUri,
      }),
    }
  }

  // A state works once, for the person and brand that started it, within ten minutes. Every failure says the same.
  async function takeAttempt(state: string, userId: string) {
    const brandId = state.split('.')[0] ?? ''
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) throw BAD_STATE
    const hash = hashOf(state)
    return withBrand(pool, brandId, async (client) => {
      const found = await client.query<{
        platform: AdapterPlatform
        user_id: string
        verifier_ct: Buffer
        expires_at: Date
        used_at: Date | null
      }>(
        `select platform, user_id, verifier_ct, expires_at, used_at from secrets.connect_attempt
         where state_hash = $1 and brand_id = $2 for update`,
        [hash, brandId],
      )
      const row = found.rows[0]
      if (row === undefined || row.used_at !== null || row.user_id !== userId || row.expires_at <= deps.now())
        throw BAD_STATE
      await client.query('update secrets.connect_attempt set used_at = $2 where state_hash = $1', [
        hash,
        deps.now(),
      ])
      const plain = JSON.parse(
        await store.unseal(client, brandId, `connect:${brandId}:${hash.toString('hex')}`, {
          nonce: row.verifier_ct.subarray(0, 12),
          ciphertext: row.verifier_ct.subarray(12),
        }),
      ) as { verifier: string; mode: 'real' | 'standin'; redirectUri: string }
      return { brandId, platform: row.platform, ...plain }
    })
  }

  async function finishConnect(input: {
    state: string
    code: string
    userId: string
  }): Promise<ConnectedResult> {
    const attempt = await takeAttempt(input.state, input.userId)
    const backend = deps.backendOf(attempt.mode, attempt.platform)
    let connected
    try {
      connected = await backend.exchangeCode({
        code: input.code,
        verifier: attempt.verifier,
        redirectUri: attempt.redirectUri,
      })
    } catch (error) {
      deps.log('connect_failed', { brandId: attempt.brandId, platform: attempt.platform }, error)
      throw new ConnectError('connect_failed', 'The platform did not accept the connection. Try again.')
    }
    // A connection already there for this platform is replaced: its tokens go first, then it is marked revoked.
    const old = await withBrand(pool, attempt.brandId, async (client) => {
      const found = await client.query<{ id: string }>(
        `select id from app.connection where brand_id = $1 and platform = $2 and status <> 'revoked'`,
        [attempt.brandId, attempt.platform],
      )
      return found.rows[0]?.id ?? null
    })
    if (old !== null)
      await revoke({ brandId: attempt.brandId, connectionId: old, reason: 'Replaced by a new connection.' })
    return withBrand(pool, attempt.brandId, async (client) => {
      const made = await client.query<{ id: string }>(
        `insert into app.connection
           (brand_id, platform, mode, account_id, account_name, scopes, status, live, expires_at, refresh_after, connected_by)
         values ($1, $2, $3, $4, $5, $6, 'connected', $7, $8, $9, $10) returning id`,
        [
          attempt.brandId,
          attempt.platform,
          attempt.mode,
          connected.accountId,
          connected.accountName,
          connected.scopes,
          attempt.mode === 'standin',
          connected.tokens.expiresAt,
          refreshAfterOf(connected.tokens),
          input.userId,
        ],
      )
      const connectionId = made.rows[0]!.id
      await store.save(client, attempt.brandId, connectionId, connected.tokens)
      return {
        connectionId,
        brandId: attempt.brandId,
        platform: attempt.platform,
        accountName: connected.accountName,
      }
    })
  }

  // A connection to the recorded stand-in, for tests and local development only (R151): the whole sign-in runs here.
  async function connectStandIn(input: {
    brandId: string
    platform: AdapterPlatform
    userId: string
  }): Promise<ConnectedResult> {
    if (!deps.config.allowStandIn)
      throw new ConnectError('not_allowed', 'Test connections are not allowed here.')
    const redirectUri = `${deps.config.publicOrigin}/connections/callback`
    const { authorizeUrl } = await startConnect({ ...input, redirectUri, mode: 'standin' })
    const redirect = await fetch(authorizeUrl, { redirect: 'manual' })
    const location = redirect.headers.get('location')
    if (location === null) throw new ConnectError('connect_failed', 'The test platform did not answer.')
    const back = new URL(location)
    return finishConnect({
      state: back.searchParams.get('state') ?? '',
      code: back.searchParams.get('code') ?? '',
      userId: input.userId,
    })
  }

  type Row = {
    id: string
    platform: AdapterPlatform
    mode: 'real' | 'standin'
    status: string
    refresh_after: Date | null
  }
  const rowOf = async (
    client: PoolClient,
    brandId: string,
    connectionId: string,
    lock: boolean,
  ): Promise<Row | undefined> =>
    (
      await client.query<Row>(
        `select id, platform, mode, status, refresh_after from app.connection where id = $1 and brand_id = $2${lock ? ' for update' : ''}`,
        [connectionId, brandId],
      )
    ).rows[0]

  // Renews a connection that is due. Two renewals at once make one platform call: the second waits on the token row,
  // then sees the new refresh time and has nothing to do.
  async function refreshIfDue(input: {
    brandId: string
    connectionId: string
  }): Promise<'refreshed' | 'not_due' | 'needs_reconnect' | 'gone'> {
    return withBrand(pool, input.brandId, async (client) => {
      const held = await store.read(client, input.brandId, input.connectionId, true)
      const row = await rowOf(client, input.brandId, input.connectionId, false)
      if (row === undefined || row.status !== 'connected' || held === null) return 'gone'
      if (row.refresh_after === null || row.refresh_after > deps.now()) return 'not_due'
      const result = await deps.backendOf(row.mode, row.platform).refresh({ tokens: held })
      if (result.kind === 'refused') {
        await client.query(
          `update app.connection set status = 'needs_reconnect', status_reason = $3, updated_at = now() where id = $1 and brand_id = $2`,
          [input.connectionId, input.brandId, result.reason.slice(0, 300)],
        )
        return 'needs_reconnect'
      }
      await store.save(client, input.brandId, input.connectionId, result.tokens)
      await client.query(
        'update app.connection set expires_at = $3, refresh_after = $4, updated_at = now() where id = $1 and brand_id = $2',
        [input.connectionId, input.brandId, result.tokens.expiresAt, refreshAfterOf(result.tokens)],
      )
      return 'refreshed'
    })
  }

  // The tick: every real connection whose renewal time has come. One failure does not stop the others.
  async function refreshDue(): Promise<{ refreshed: number; failed: number }> {
    const brands = await pool.query<{ id: string }>('select app.brands_with_connection_refresh_due() as id')
    let refreshed = 0
    let failed = 0
    for (const { id: brandId } of brands.rows) {
      const due = await withBrand(pool, brandId, async (client) =>
        (
          await client.query<{ id: string }>(
            `select id from app.connection where brand_id = $1 and status = 'connected' and mode = 'real'
               and refresh_after is not null and refresh_after <= $2`,
            [brandId, deps.now()],
          )
        ).rows.map((r) => r.id),
      )
      for (const connectionId of due) {
        try {
          if ((await refreshIfDue({ brandId, connectionId })) === 'refreshed') refreshed += 1
        } catch (error) {
          failed += 1
          deps.log('refresh_failed', { brandId, connectionId }, error)
        }
      }
    }
    return { refreshed, failed }
  }

  // Asks the platform to revoke, then deletes the tokens whatever it answered. `confirmed` says whether it did.
  async function revoke(input: {
    brandId: string
    connectionId: string
    reason?: string
  }): Promise<{ confirmed: boolean }> {
    return withBrand(pool, input.brandId, async (client) => {
      const row = await rowOf(client, input.brandId, input.connectionId, true)
      if (row === undefined) throw new ConnectError('not_found', 'That connection was not found.')
      let confirmed = false
      try {
        const held = await store.read(client, input.brandId, input.connectionId, true)
        if (held !== null)
          confirmed = (await deps.backendOf(row.mode, row.platform).revoke({ tokens: held })).confirmed
      } catch (error) {
        deps.log('revoke_not_confirmed', { brandId: input.brandId, connectionId: input.connectionId }, error)
      }
      await store.remove(client, input.brandId, input.connectionId)
      await client.query(
        `update app.connection set status = 'revoked', status_reason = $3, live = false, updated_at = now() where id = $1 and brand_id = $2`,
        [input.connectionId, input.brandId, (input.reason ?? 'Disconnected.').slice(0, 300)],
      )
      return { confirmed }
    })
  }

  async function markNeedsReconnect(brandId: string, connectionId: string, reason: string): Promise<void> {
    await withBrand(pool, brandId, (client) =>
      client.query(
        `update app.connection set status = 'needs_reconnect', status_reason = $3, updated_at = now()
         where id = $1 and brand_id = $2 and status = 'connected'`,
        [connectionId, brandId, reason.slice(0, 300)],
      ),
    )
  }

  return {
    startConnect,
    finishConnect,
    connectStandIn,
    refreshIfDue,
    refreshDue,
    revoke,
    markNeedsReconnect,
    errorName,
  }
}

export type Connections = ReturnType<typeof createConnections>
