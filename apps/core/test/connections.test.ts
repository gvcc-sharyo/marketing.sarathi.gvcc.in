import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lazyConnector, startConnector, type RunningConnector } from './connector-support.ts'
import {
  addBrand,
  addUser,
  createStack,
  enrolledClient,
  totp,
  type Stack,
  type TestClient,
} from './support.ts'

const PASSWORD = 'correct horse battery'
let stack: Stack
let connector: RunningConnector
let brandId: string
let otherBrandId: string
let owner: { client: TestClient; secret: string }
let admin: { client: TestClient; secret: string }
let approver: TestClient
let viewer: TestClient
let outsider: { client: TestClient; secret: string }
let everyReply = ''

const base = (id: string, rest = '') => `/api/v1/brands/${id}/connections${rest}`
// Replies are collected so one test can prove none of them carries a token.
async function call(client: TestClient, method: string, path: string, body?: unknown) {
  const reply = await client.request(method, path, body === undefined ? {} : { body })
  everyReply += `${reply.text}\n`
  return reply
}

beforeAll(async () => {
  const lazy = lazyConnector()
  stack = await createStack({ connector: lazy.port, allowStandIn: true })
  connector = await startConnector(stack)
  lazy.use(connector.port)
  brandId = await addBrand(stack, 'conn-a')
  otherBrandId = await addBrand(stack, 'conn-b')
  await addUser(stack, { email: 'owner@example.test', password: PASSWORD, platformOwner: true })
  await addUser(stack, { email: 'admin@example.test', password: PASSWORD, role: 'brand_admin', brandId })
  await addUser(stack, { email: 'approver@example.test', password: PASSWORD, role: 'approver', brandId })
  await addUser(stack, { email: 'viewer@example.test', password: PASSWORD, role: 'viewer', brandId })
  await addUser(stack, {
    email: 'outsider@example.test',
    password: PASSWORD,
    role: 'brand_admin',
    brandId: otherBrandId,
  })
  owner = await enrolledClient(stack, 'owner@example.test', PASSWORD)
  admin = await enrolledClient(stack, 'admin@example.test', PASSWORD)
  approver = (await enrolledClient(stack, 'approver@example.test', PASSWORD)).client
  viewer = (await enrolledClient(stack, 'viewer@example.test', PASSWORD)).client
  outsider = await enrolledClient(stack, 'outsider@example.test', PASSWORD)
}, 120_000)
afterAll(async () => {
  await connector?.stop()
  await stack?.close()
})

describe('connecting a channel', () => {
  it('needs the actor’s own code: none or a wrong one is refused and nothing is stored', async () => {
    const none = await call(admin.client, 'POST', base(brandId, '/start'), { platform: 'instagram' })
    expect(none.status).toBe(400)
    const wrong = await call(admin.client, 'POST', base(brandId, '/start'), {
      platform: 'instagram',
      code: '000000',
    })
    expect(wrong.status).toBe(403)
    const rows = await stack.db.admin.query('select count(*)::int as n from secrets.connect_attempt')
    expect(rows.rows[0].n).toBe(0)
  })

  it('refuses a real connection while the real backends are off (D1 to D4), with a plain answer and nothing stored', async () => {
    const started = await call(admin.client, 'POST', base(brandId, '/start'), {
      platform: 'instagram',
      code: totp(admin.secret),
    })
    expect(started.status, started.text).toBe(409)
    expect(started.json.error.code).toBe('not_enabled')
    expect((await stack.db.admin.query('select count(*)::int as n from app.connection')).rows[0].n).toBe(0)
  })

  it('refuses an approver and a viewer, and says 404 to a brand admin of another brand', async () => {
    expect(
      (await call(approver, 'POST', base(brandId, '/start'), { platform: 'instagram', code: '123456' }))
        .status,
    ).toBe(403)
    expect(
      (await call(viewer, 'POST', base(brandId, '/start'), { platform: 'instagram', code: '123456' })).status,
    ).toBe(403)
    expect(
      (
        await call(outsider.client, 'POST', base(brandId, '/start'), {
          platform: 'instagram',
          code: totp(outsider.secret),
        })
      ).status,
    ).toBe(404)
  })
})

describe('the stand-in connection and what is listed', () => {
  let connectionId: string

  it('connects the stand-in for an admin, and every member can read the status (no token anywhere)', async () => {
    const made = await call(admin.client, 'POST', base(brandId, '/standin'), { platform: 'instagram' })
    expect(made.status, made.text).toBe(201)
    connectionId = made.json.connectionId
    for (const client of [admin.client, approver, viewer, owner.client]) {
      const list = await call(client, 'GET', base(brandId))
      expect(list.status).toBe(200)
      expect(list.json.connections).toEqual([
        expect.objectContaining({
          id: connectionId,
          platform: 'instagram',
          channelName: 'Instagram',
          status: 'connected',
          live: true,
          mode: 'standin',
          accountName: 'Stand-in account',
        }),
      ])
    }
    // Another brand sees nothing of it.
    expect((await call(outsider.client, 'GET', base(otherBrandId))).json.connections).toEqual([])
    expect((await call(outsider.client, 'GET', base(brandId))).status).toBe(404)
  })

  it('audits the connection, and no reply of this file holds a token', async () => {
    const audit = stack.audit.entries.map((e) => e.action)
    expect(audit).toContain('connection.connected')
    const tokens = await stack.db.admin.query('select ciphertext from secrets.connection_token')
    expect(tokens.rowCount).toBeGreaterThan(0)
    const issued = connector.standIn.ledger()
    expect(issued.requests.some((r) => r.path === '/oauth/token')).toBe(true)
    expect(everyReply).not.toMatch(/access-\d+-/)
    expect(everyReply).not.toMatch(/refresh-\d+-/)
    expect(everyReply.toLowerCase()).not.toContain('token')
  })

  it('lets only the platform owner switch a connection live, with a code', async () => {
    const path = base(brandId, `/${connectionId}`)
    expect((await call(admin.client, 'PATCH', path, { live: false, code: totp(admin.secret) })).status).toBe(
      403,
    )
    expect((await call(owner.client, 'PATCH', path, { live: false, code: '000000' })).status).toBe(403)
    const off = await call(owner.client, 'PATCH', path, { live: false, code: totp(owner.secret) })
    expect(off.status, off.text).toBe(200)
    expect(
      (await stack.db.admin.query('select live from app.connection where id = $1', [connectionId])).rows[0]
        .live,
    ).toBe(false)
    expect(stack.audit.entries.map((e) => e.action)).toContain('connection.live_changed')
    // A brand admin may not switch live at all; the owner naming another brand's connection id finds nothing.
    const other = base(otherBrandId, `/${connectionId}`)
    expect(
      (await call(outsider.client, 'PATCH', other, { live: true, code: totp(outsider.secret) })).status,
    ).toBe(403)
    expect((await call(owner.client, 'PATCH', other, { live: true, code: totp(owner.secret) })).status).toBe(
      404,
    )
  })

  it('disconnects with a code: the platform is asked to revoke and the status becomes revoked', async () => {
    const path = base(brandId, `/${connectionId}/disconnect`)
    expect((await call(admin.client, 'POST', path, {})).status).toBe(400)
    expect((await call(admin.client, 'POST', path, { code: '000000' })).status).toBe(403)
    const before = connector.standIn.ledger().revocations
    const done = await call(admin.client, 'POST', path, { code: totp(admin.secret) })
    expect(done.status, done.text).toBe(200)
    expect(done.json).toEqual({ disconnected: true, platformConfirmed: true })
    expect(connector.standIn.ledger().revocations).toBe(before + 1)
    expect(
      (await stack.db.admin.query('select status from app.connection where id = $1', [connectionId])).rows[0]
        .status,
    ).toBe('revoked')
    expect((await call(admin.client, 'GET', base(brandId))).json.connections).toEqual([])
    expect(stack.audit.entries.map((e) => e.action)).toContain('connection.disconnected')
    expect(
      (
        await call(outsider.client, 'POST', base(otherBrandId, `/${connectionId}/disconnect`), {
          code: totp(outsider.secret),
        })
      ).status,
    ).toBe(404)
  })
})

describe('the callback', () => {
  it('connects once for the person who started, and sends everyone else back without connecting', async () => {
    // A state started through the service by the admin, for the stand-in (what the Connect button does in the
    // browser stack): the person is sent to the platform, then back here with a code.
    const started = await connector.port.startConnect({
      brandId,
      platform: 'facebook',
      userId: (await stack.db.admin.query(`select id from auth."user" where email = 'admin@example.test'`))
        .rows[0].id,
      redirectUri: 'https://app.example.test/api/v1/connections/callback',
      mode: 'standin',
    })
    const back = await fetch(started.authorizeUrl, { redirect: 'manual' })
    const location = new URL(back.headers.get('location')!)
    const query = `?state=${encodeURIComponent(location.searchParams.get('state')!)}&code=${encodeURIComponent(location.searchParams.get('code')!)}`
    // Another person's callback is refused and sent to the failure page; nothing is connected.
    const stolen = await outsider.client.request('GET', `/api/v1/connections/callback${query}`)
    expect(stolen.status).toBe(302)
    expect(
      (
        await stack.db.admin.query(
          `select count(*)::int as n from app.connection where platform = 'facebook'`,
        )
      ).rows[0].n,
    ).toBe(0)
    const ok = await admin.client.request('GET', `/api/v1/connections/callback${query}`)
    expect(ok.status).toBe(302)
    expect(ok.headers.get('location')).toBe(
      `https://app.example.test/b/${brandId}/settings/connections?connected=facebook`,
    )
    expect(
      (
        await stack.db.admin.query(
          `select count(*)::int as n from app.connection where platform = 'facebook'`,
        )
      ).rows[0].n,
    ).toBe(1)
    // The same state twice is refused.
    const again = await admin.client.request('GET', `/api/v1/connections/callback${query}`)
    expect(again.headers.get('location')).toContain('connect_failed=1')
    expect(
      (
        await stack.db.admin.query(
          `select count(*)::int as n from app.connection where platform = 'facebook'`,
        )
      ).rows[0].n,
    ).toBe(1)
  })

  it('needs a signed-in person', async () => {
    expect(
      (await stack.newClient().request('GET', '/api/v1/connections/callback?state=a&code=b')).status,
    ).toBe(401)
  })
})

describe('where stand-ins are not allowed', () => {
  it('is a 404 for the stand-in route in a stack that does not allow stand-ins', async () => {
    const closed = await createStack({ connector: connector.port, allowStandIn: false })
    try {
      const id = await addBrand(closed, 'conn-closed')
      await addUser(closed, { email: 'c@example.test', password: PASSWORD, role: 'brand_admin', brandId: id })
      const c = await enrolledClient(closed, 'c@example.test', PASSWORD)
      expect(
        (await c.client.request('POST', base(id, '/standin'), { body: { platform: 'instagram' } })).status,
      ).toBe(404)
    } finally {
      await closed.close()
    }
  })
})
