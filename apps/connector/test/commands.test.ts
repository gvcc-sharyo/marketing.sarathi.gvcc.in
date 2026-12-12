import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPool, withBrand, type Pool } from '@mkt/db'
import { createTestDatabase, seedBrand, type TestDatabase } from '@mkt/db/testing'
import { requireDatabase } from '@mkt/test-support'
import { createStandInBackend } from '../src/adapters/standin-backend.ts'
import { createStandInPlatform, type StandInPlatform } from '../src/adapters/standin-platform.ts'
import { createCommands, mountCommandRoutes } from '../src/commands.ts'
import { createConnections } from '../src/connections.ts'
import { createLog } from '../src/logger.ts'
import { createConnectorApp, listen } from '../src/server.ts'
import { signedHeaders } from '../src/service-auth.ts'
import { createTokenStore } from '../src/token-store.ts'
import { commandOf } from './support.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const SECRET = 'connector-secret-'.padEnd(48, 'c')
const ORIGIN = 'https://app.example.test'
let db: TestDatabase
let pool: Pool
let platform: StandInPlatform
let userA: string
let versionA: { id: string; hash: string; scheme: string }
let approvalA: string
let connectionA: string
let lines: string[]
let server: { url: string; stop(): Promise<void> }
let commands: ReturnType<typeof createCommands>
const store = createTokenStore(randomBytes(32))
const PNG = Buffer.from('a stand-in picture, not really a png')
const PNG_SHA = createHash('sha256').update(PNG).digest('hex')

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  await seedBrand(db, A, 'brand-a')
  await seedBrand(db, B, 'brand-b')
  pool = createPool(db.urlFor('connection'))
  userA = (await db.admin.query('select user_id from app.membership where brand_id = $1', [A])).rows[0]
    .user_id
  const v = (
    await db.admin.query('select id, hash, hash_scheme from app.content_version where brand_id = $1', [A])
  ).rows[0]
  versionA = { id: v.id, hash: v.hash, scheme: v.hash_scheme }
  approvalA = (
    await db.admin.query(
      `insert into app.approval (brand_id, content_version_id, version_hash, hash_scheme, decision, decided_by)
       values ($1, $2, $3, $4, 'approved', $5) returning id`,
      [A, versionA.id, versionA.hash, versionA.scheme, userA],
    )
  ).rows[0].id
  await db.admin.query(
    'insert into app.post_media (brand_id, sha256, mime, bytes, width, height) values ($1, $2, $3, $4, 1080, 1080)',
    [A, PNG_SHA, 'image/png', PNG],
  )
}, 120_000)
beforeEach(async () => {
  lines = []
  platform = await createStandInPlatform()
  const log = createLog((l) => lines.push(l))
  const backendOf = (_m: 'real' | 'standin', p: string) =>
    createStandInBackend({ baseUrl: platform.url, platform: p as 'instagram', timeoutMs: 300 })
  const connections = createConnections({
    pool,
    config: { allowStandIn: true, publicOrigin: ORIGIN },
    tokens: store,
    backendOf,
    now: () => new Date(),
    log,
  })
  commands = createCommands({
    pool,
    config: { allowStandIn: true, publicOrigin: ORIGIN, connectorSecret: SECRET },
    tokens: store,
    backendOf,
    connections,
    now: () => new Date(),
    log,
  })
  const made = await connections.connectStandIn({ brandId: A, platform: 'instagram', userId: userA })
  connectionA = made.connectionId
  const app = createConnectorApp({
    secret: SECRET,
    log,
    mount: (r) => mountCommandRoutes(r, commands, connections, log),
  })
  server = await listen(app, 0, '127.0.0.1')
})
afterAll(async () => {
  await pool?.end()
  await db?.drop()
})
const after = async () => {
  await server.stop()
  await platform.stop()
}

// A publish action for the seeded version in the given state; an earlier live one is cancelled first.
async function action(
  state: 'pending' | 'submitted' | 'unknown',
  over: { command?: object; platform?: string; connectionId?: string | null } = {},
): Promise<{ id: string; key: string }> {
  await db.admin.query(
    `update app.outbox_action set cancelled_at = now() where brand_id = $1 and cancelled_at is null and kind = 'publish'`,
    [A],
  )
  const key = randomUUID()
  const command =
    over.command ??
    commandOf({
      versionId: versionA.id,
      media: { sha256: PNG_SHA, mime: 'image/png', byteLength: PNG.length, width: 1080, height: 1080 },
    })
  const r = await db.admin.query(
    `insert into app.outbox_action (brand_id, kind, content_version_id, approval_id, state, idempotency_key, platform, connection_id, command, scheduled_at, submitted_at)
     values ($1, 'publish', $2, $3, $4, $5, $6, $7, $8, now(), now()) returning id`,
    [
      A,
      versionA.id,
      approvalA,
      state,
      key,
      over.platform ?? 'instagram',
      over.connectionId === undefined ? connectionA : over.connectionId,
      JSON.stringify(command),
    ],
  )
  return { id: r.rows[0].id, key }
}
const call = (path: string, body: unknown, headers?: Record<string, string>) => {
  const raw = JSON.stringify(body)
  return fetch(server.url + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(headers ?? signedHeaders(SECRET, 'POST', path, raw, new Date())),
    },
    body: raw,
  })
}

describe('publish', () => {
  it('sends a submitted action to the stand-in once, with the action key, its text and its stored picture', async () => {
    const a = await action('submitted')
    const reply = await call('/v1/publish', { brandId: A, actionId: a.id })
    expect(reply.status).toBe(200)
    expect(await reply.json()).toMatchObject({ kind: 'accepted' })
    const ledger = platform.ledger()
    expect(ledger.posts).toHaveLength(1)
    expect(ledger.posts[0]).toMatchObject({
      idempotencyKey: a.key,
      text: 'The sent words\n\n#water',
      mediaSha256: PNG_SHA,
    })
    await after()
  })

  it('refuses a pending action as wrong_state, and records nothing', async () => {
    const a = await action('pending')
    const reply = await call('/v1/publish', { brandId: A, actionId: a.id })
    expect(reply.status).toBe(409)
    expect(await reply.json()).toMatchObject({ error: { code: 'wrong_state' } })
    expect(platform.ledger().posts).toHaveLength(0)
    await after()
  })

  it("cannot see another brand's action", async () => {
    const a = await action('submitted')
    const reply = await call('/v1/publish', { brandId: B, actionId: a.id })
    expect(reply.status).toBe(404)
    expect(platform.ledger().posts).toHaveLength(0)
    await after()
  })

  it('refuses a body that carries more than the ids (a text, an address), and an unsigned call', async () => {
    const a = await action('submitted')
    for (const extra of [{ text: 'Buy now' }, { url: 'https://evil.example' }, { destination: 'x' }]) {
      const reply = await call('/v1/publish', { brandId: A, actionId: a.id, ...extra })
      expect(reply.status).toBe(400)
    }
    expect((await call('/v1/publish', { brandId: A, actionId: a.id }, {})).status).toBe(401)
    expect(platform.ledger().posts).toHaveLength(0)
    await after()
  })

  it('refuses an action whose platform is not the connection platform', async () => {
    const a = await action('submitted', {
      platform: 'facebook',
      command: commandOf({ platform: 'facebook', versionId: versionA.id }),
    })
    const reply = await call('/v1/publish', { brandId: A, actionId: a.id })
    expect(reply.status).toBe(409)
    expect(await reply.json()).toMatchObject({ error: { code: 'platform_mismatch' } })
    const none = await action('submitted', { connectionId: null })
    expect((await call('/v1/publish', { brandId: A, actionId: none.id })).status).toBe(409)
    expect(platform.ledger().posts).toHaveLength(0)
    await after()
  })

  it('refuses when the picture is missing or has changed since it was frozen', async () => {
    const missing = await action('submitted', {
      command: commandOf({
        versionId: versionA.id,
        media: { sha256: 'a'.repeat(64), mime: 'image/png', byteLength: 3, width: 1, height: 1 },
      }),
    })
    expect(await (await call('/v1/publish', { brandId: A, actionId: missing.id })).json()).toMatchObject({
      error: { code: 'no_media' },
    })
    await db.admin.query('update app.post_media set bytes = $2 where brand_id = $1 and sha256 = $3', [
      A,
      Buffer.from('changed'),
      PNG_SHA,
    ])
    const changed = await action('submitted')
    expect(await (await call('/v1/publish', { brandId: A, actionId: changed.id })).json()).toMatchObject({
      error: { code: 'media_mismatch' },
    })
    await db.admin.query('update app.post_media set bytes = $2 where brand_id = $1 and sha256 = $3', [
      A,
      PNG,
      PNG_SHA,
    ])
    expect(platform.ledger().posts).toHaveLength(0)
    await after()
  })

  it('says auth_lost and flips the connection to needs_reconnect when the platform revokes the token', async () => {
    const a = await action('submitted')
    platform.script('revoke_token')
    expect(await (await call('/v1/publish', { brandId: A, actionId: a.id })).json()).toEqual({
      kind: 'auth_lost',
    })
    const row = (await db.admin.query('select status from app.connection where id = $1', [connectionA]))
      .rows[0]
    expect(row.status).toBe('needs_reconnect')
    // A later send finds no working connection.
    const b = await action('submitted')
    expect((await call('/v1/publish', { brandId: A, actionId: b.id })).status).toBe(409)
    await after()
  })

  it('carries no token in a reply or a log line', async () => {
    const a = await action('submitted')
    const tokens = await withBrand(pool, A, (c) => store.read(c, A, connectionA))
    const replies = [
      await (await call('/v1/publish', { brandId: A, actionId: a.id })).text(),
      await (await call('/v1/publish', { brandId: A, actionId: a.id })).text(),
      await (await call('/v1/find', { brandId: A, actionId: a.id })).text(),
    ]
    platform.script('refuse')
    const b = await action('submitted')
    replies.push(await (await call('/v1/publish', { brandId: A, actionId: b.id })).text())
    const everything = replies.join('\n') + lines.join('\n')
    expect(everything).not.toContain(tokens!.accessToken)
    expect(everything).not.toContain(tokens!.refreshToken!)
    expect(lines.length).toBeGreaterThan(0)
    await after()
  })
})

describe('find', () => {
  it('finds the post of an unknown action, and says not found with a healthy platform when it is not there', async () => {
    const a = await action('submitted')
    platform.script('timeout_after_accept')
    expect(await (await call('/v1/publish', { brandId: A, actionId: a.id })).json()).toMatchObject({
      kind: 'unknown',
    })
    await db.admin.query(`update app.outbox_action set state = 'unknown' where id = $1`, [a.id])
    expect(await (await call('/v1/find', { brandId: A, actionId: a.id })).json()).toMatchObject({
      kind: 'found',
    })
    const b = await action('unknown', {
      command: commandOf({ versionId: versionA.id, text: 'Words never sent' }),
    })
    expect(await (await call('/v1/find', { brandId: A, actionId: b.id })).json()).toEqual({
      kind: 'not_found',
      platformHealthy: true,
    })
    await after()
  })

  it('refuses a find for an action that is not unknown, and cannot tell when the platform is down', async () => {
    const a = await action('submitted')
    expect((await call('/v1/find', { brandId: A, actionId: a.id })).status).toBe(409)
    const u = await action('unknown')
    await platform.stop()
    expect(await (await call('/v1/find', { brandId: A, actionId: u.id })).json()).toEqual({
      kind: 'cannot_tell',
    })
    await server.stop()
  })
})
