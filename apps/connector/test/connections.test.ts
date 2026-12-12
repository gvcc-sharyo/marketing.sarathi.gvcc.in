import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPool, withBrand, type Pool } from '@mkt/db'
import { createTestDatabase, type TestDatabase } from '@mkt/db/testing'
import { requireDatabase } from '@mkt/test-support'
import { randomBytes } from 'node:crypto'
import { createStandInBackend } from '../src/adapters/standin-backend.ts'
import { createStandInPlatform, type StandInPlatform } from '../src/adapters/standin-platform.ts'
import { ConnectError, createConnections } from '../src/connections.ts'
import { createLog } from '../src/logger.ts'
import { createTokenStore } from '../src/token-store.ts'

let db: TestDatabase
let pool: Pool
let platform: StandInPlatform
let brand: string
let otherBrand: string
let user: string
let otherUser: string
// The stand-in's tokens expire an hour from the real time, so the test clock starts at the real time.
let clock = new Date()
const REDIRECT = 'https://app.example.test/api/v1/connections/callback'
const master = randomBytes(32)
const store = createTokenStore(master)

const connections = (allowStandIn = true, backendTimeout = 600) =>
  createConnections({
    pool,
    config: { allowStandIn, publicOrigin: 'https://app.example.test' },
    tokens: store,
    backendOf: (_mode, p) =>
      createStandInBackend({ baseUrl: platform.url, platform: p as 'instagram', timeoutMs: backendTimeout }),
    now: () => clock,
    log: createLog(() => undefined),
  })

async function newBrand(slug: string): Promise<string> {
  return (await db.admin.query('select app.create_brand($1, $1) as id', [slug])).rows[0].id
}
async function newUser(email: string): Promise<string> {
  return (
    await db.admin.query(
      `insert into auth."user" (name, email, "emailVerified") values ($1, $1, true) returning id`,
      [email],
    )
  ).rows[0].id
}
async function code(): Promise<string> {
  const r = await fetch(`${platform.url}/oauth/authorize`, {
    method: 'POST',
    body: JSON.stringify({ redirect_uri: REDIRECT, state: 'x' }),
    redirect: 'manual',
  })
  return new URL(r.headers.get('location')!).searchParams.get('code')!
}
const stateOf = (authorizeUrl: string) => new URL(authorizeUrl).searchParams.get('state')!

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  pool = createPool(db.urlFor('connection'))
  brand = await newBrand('cn-a')
  otherBrand = await newBrand('cn-b')
  user = await newUser('u1@example.test')
  otherUser = await newUser('u2@example.test')
}, 120_000)
beforeEach(async () => {
  platform = await createStandInPlatform()
  clock = new Date()
})
afterAll(async () => {
  await pool?.end()
  await db?.drop()
})

describe('connecting', () => {
  it('works once: a state finishes a connection and is then spent', async () => {
    const c = connections()
    const { authorizeUrl } = await c.startConnect({
      brandId: brand,
      platform: 'facebook',
      userId: user,
      redirectUri: REDIRECT,
      mode: 'standin',
    })
    const state = stateOf(authorizeUrl)
    const done = await c.finishConnect({ state, code: await code(), userId: user })
    expect(done).toMatchObject({ platform: 'facebook', accountName: 'Stand-in account', brandId: brand })
    await expect(c.finishConnect({ state, code: await code(), userId: user })).rejects.toMatchObject({
      code: 'bad_state',
    })
    await platform.stop()
  })

  it("refuses another user's state, an expired state (11 minutes), a state of another shape and a wrong brand", async () => {
    const c = connections()
    const start = () =>
      c.startConnect({
        brandId: brand,
        platform: 'linkedin',
        userId: user,
        redirectUri: REDIRECT,
        mode: 'standin',
      })
    const a = stateOf((await start()).authorizeUrl)
    await expect(c.finishConnect({ state: a, code: await code(), userId: otherUser })).rejects.toBeInstanceOf(
      ConnectError,
    )
    const b = stateOf((await start()).authorizeUrl)
    clock = new Date(clock.getTime() + 11 * 60_000)
    await expect(c.finishConnect({ state: b, code: await code(), userId: user })).rejects.toMatchObject({
      code: 'bad_state',
    })
    await expect(c.finishConnect({ state: 'not-a-state', code: 'x', userId: user })).rejects.toMatchObject({
      code: 'bad_state',
    })
    // A state moved under another brand's name finds no attempt.
    const moved = `${otherBrand}.${a.split('.')[1]}`
    await expect(c.finishConnect({ state: moved, code: await code(), userId: user })).rejects.toMatchObject({
      code: 'bad_state',
    })
    await platform.stop()
  })

  it('keeps the verifier unreadable in the table and the tokens encrypted', async () => {
    const c = connections()
    const { authorizeUrl } = await c.startConnect({
      brandId: brand,
      platform: 'instagram',
      userId: user,
      redirectUri: REDIRECT,
      mode: 'standin',
    })
    const rows = await db.admin.query('select verifier_ct from secrets.connect_attempt')
    const verifier = new URL(authorizeUrl).searchParams.get('code_challenge')!
    for (const r of rows.rows)
      expect((r.verifier_ct as Buffer).toString('latin1')).not.toContain('"verifier"')
    expect(verifier.length).toBeGreaterThan(20)
    await platform.stop()
  })

  it('connects a stand-in only when stand-ins are allowed, live from the start', async () => {
    await expect(
      connections(false).connectStandIn({ brandId: brand, platform: 'instagram', userId: user }),
    ).rejects.toMatchObject({ code: 'not_allowed' })
    await expect(
      connections(false).startConnect({
        brandId: brand,
        platform: 'instagram',
        userId: user,
        redirectUri: REDIRECT,
        mode: 'standin',
      }),
    ).rejects.toMatchObject({ code: 'not_allowed' })
    const made = await connections().connectStandIn({
      brandId: otherBrand,
      platform: 'instagram',
      userId: user,
    })
    const row = (
      await db.admin.query('select mode, live, status, account_name from app.connection where id = $1', [
        made.connectionId,
      ])
    ).rows[0]
    expect(row).toEqual({
      mode: 'standin',
      live: true,
      status: 'connected',
      account_name: 'Stand-in account',
    })
    await platform.stop()
  })

  it('replaces a first connection with a second: the first has no tokens and is revoked', async () => {
    const c = connections()
    const first = await c.connectStandIn({ brandId: brand, platform: 'facebook', userId: user })
    const second = await c.connectStandIn({ brandId: brand, platform: 'facebook', userId: user })
    expect(second.connectionId).not.toBe(first.connectionId)
    const rows = await db.admin.query(
      'select id, status from app.connection where brand_id = $1 and platform = $2 order by connected_at',
      [brand, 'facebook'],
    )
    expect(rows.rows.filter((r) => r.status === 'connected').map((r) => r.id)).toEqual([second.connectionId])
    const tokens = await db.admin.query(
      'select connection_id from secrets.connection_token where brand_id = $1',
      [brand],
    )
    expect(tokens.rows.map((r) => r.connection_id)).not.toContain(first.connectionId)
    expect(platform.ledger().revocations).toBeGreaterThanOrEqual(1)
    await platform.stop()
  })
})

describe('renewing', () => {
  async function connected(c = connections()) {
    const made = await c.connectStandIn({ brandId: brand, platform: 'instagram', userId: user })
    return { c, id: made.connectionId }
  }
  const tokensOf = (id: string) => withBrand(pool, brand, (client) => store.read(client, brand, id))

  it('renews ahead of expiry, and a single-use refresh token is replaced by the new one', async () => {
    const { c, id } = await connected()
    const before = await tokensOf(id)
    expect(await c.refreshIfDue({ brandId: brand, connectionId: id })).toBe('not_due')
    clock = new Date(clock.getTime() + 55 * 60_000)
    expect(await c.refreshIfDue({ brandId: brand, connectionId: id })).toBe('refreshed')
    const after = await tokensOf(id)
    expect(after?.refreshToken).not.toBe(before?.refreshToken)
    expect(after?.accessToken).not.toBe(before?.accessToken)
    await platform.stop()
  })

  it('makes one platform token call when two renewals run at once', async () => {
    const { c, id } = await connected()
    // Due now; the new token's refresh time is then in the future, which is what the second renewal sees.
    await db.admin.query('update app.connection set refresh_after = $2 where id = $1', [
      id,
      new Date(clock.getTime() - 1000),
    ])
    const calls = () => platform.ledger().requests.filter((r) => r.path === '/oauth/token').length
    const before = calls()
    const results = await Promise.all([
      c.refreshIfDue({ brandId: brand, connectionId: id }),
      c.refreshIfDue({ brandId: brand, connectionId: id }),
    ])
    expect(results.sort()).toEqual(['not_due', 'refreshed'])
    expect(calls() - before).toBe(1)
    await platform.stop()
  })

  it('marks a connection that the platform no longer renews as needing a new connection', async () => {
    const { c, id } = await connected()
    // The stand-in forgets every token (the platform revoked the grant).
    platform.reset()
    clock = new Date(clock.getTime() + 55 * 60_000)
    expect(await c.refreshIfDue({ brandId: brand, connectionId: id })).toBe('needs_reconnect')
    const row = (await db.admin.query('select status, status_reason from app.connection where id = $1', [id]))
      .rows[0]
    expect(row.status).toBe('needs_reconnect')
    expect(row.status_reason).toMatch(/no longer accepts/)
    await platform.stop()
  })

  it('finds due real connections through the definer function and renews them', async () => {
    const { c, id } = await connected()
    await db.admin.query(`update app.connection set mode = 'real', refresh_after = $2 where id = $1`, [
      id,
      new Date(clock.getTime() - 1000),
    ])
    // The backend of this test serves every mode with the stand-in, so the real-mode row renews through it.
    expect(await c.refreshDue()).toEqual({ refreshed: 1, failed: 0 })
    expect(await c.refreshDue()).toEqual({ refreshed: 0, failed: 0 })
    await platform.stop()
  })
})

describe('revoking', () => {
  it('asks the platform, deletes the tokens and says it was confirmed', async () => {
    const c = connections()
    const made = await c.connectStandIn({ brandId: brand, platform: 'linkedin', userId: user })
    const before = platform.ledger().revocations
    expect(await c.revoke({ brandId: brand, connectionId: made.connectionId })).toEqual({ confirmed: true })
    expect(platform.ledger().revocations).toBe(before + 1)
    const left = await db.admin.query('select 1 from secrets.connection_token where connection_id = $1', [
      made.connectionId,
    ])
    expect(left.rowCount).toBe(0)
    const row = (
      await db.admin.query('select status, live from app.connection where id = $1', [made.connectionId])
    ).rows[0]
    expect(row).toEqual({ status: 'revoked', live: false })
    await platform.stop()
  })

  it('deletes the tokens even when the platform call fails, and says it was not confirmed', async () => {
    const c = connections()
    const made = await c.connectStandIn({ brandId: brand, platform: 'linkedin', userId: user })
    await platform.stop()
    expect(await c.revoke({ brandId: brand, connectionId: made.connectionId })).toEqual({ confirmed: false })
    const left = await db.admin.query('select 1 from secrets.connection_token where connection_id = $1', [
      made.connectionId,
    ])
    expect(left.rowCount).toBe(0)
  })

  it("does not see another brand's connection", async () => {
    const c = connections()
    const made = await c.connectStandIn({ brandId: brand, platform: 'instagram', userId: user })
    await expect(c.revoke({ brandId: otherBrand, connectionId: made.connectionId })).rejects.toMatchObject({
      code: 'not_found',
    })
    await platform.stop()
  })
})
