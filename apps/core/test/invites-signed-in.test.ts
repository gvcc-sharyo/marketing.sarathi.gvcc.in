import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createInvite } from '../src/auth/invites.ts'
import {
  ORIGIN,
  addBrand,
  addUser,
  createStack,
  enrolledClient,
  tokenFromMail,
  type Stack,
  type TestClient,
} from './support.ts'

const PASSWORD = 'a long enough password'

describe('accepting an invite while signed in (a second business, one account)', () => {
  let stack: Stack
  let brandA: string
  let brandB: string
  let inviter: string
  let meera: TestClient
  let other: TestClient

  beforeAll(async () => {
    stack = await createStack()
    brandA = await addBrand(stack, 'brand-a')
    brandB = await addBrand(stack, 'brand-b')
    inviter = await addUser(stack, {
      email: 'owner-b@example.test',
      password: PASSWORD,
      role: 'brand_admin',
      brandId: brandB,
    })
    await addUser(stack, {
      email: 'meera@example.test',
      password: PASSWORD,
      role: 'brand_admin',
      brandId: brandA,
    })
    await addUser(stack, { email: 'other@example.test', password: PASSWORD, role: 'viewer', brandId: brandA })
    meera = (await enrolledClient(stack, 'meera@example.test', PASSWORD)).client
    other = (await enrolledClient(stack, 'other@example.test', PASSWORD)).client
  })
  afterAll(async () => stack?.close())

  async function invite(email: string, brandId = brandB, role: 'brand_admin' | 'viewer' = 'brand_admin') {
    const before = stack.mailer.sent.length
    await createInvite(stack.appPool, stack.mailer, {
      brandId,
      email,
      role,
      invitedBy: inviter,
      origin: ORIGIN,
    })
    return tokenFromMail(stack.mailer.sent[before]!)
  }
  const accept = (client: TestClient, token: string) =>
    client.request('POST', '/api/v1/invites/accept-signed-in', { body: { token } })

  it('adds the second business to the same account', async () => {
    const token = await invite('Meera@Example.test')
    const res = await accept(meera, token)
    expect(res.status).toBe(200)
    expect(res.json).toEqual({ brandId: brandB, role: 'brand_admin' })
    const list = (await meera.request('GET', '/api/v1/brands')).json.brands as Array<{ id: string }>
    expect(list.map((b) => b.id).sort()).toEqual([brandA, brandB].sort())
    const users = await stack.db.admin.query(
      `select count(*)::int as n from auth."user" where email = 'meera@example.test'`,
    )
    expect(users.rows[0].n).toBe(1)
    expect(stack.audit.entries.some((e) => e.action === 'auth.invite_accepted' && e.brandId === brandB)).toBe(
      true,
    )
  })

  it('refuses an invite made for another email, and grants nothing', async () => {
    const token = await invite('someone-else@example.test')
    const res = await accept(other, token)
    expect(res.status).toBe(403)
    expect(res.json.error.code).toBe('invite_for_other_email')
    const m = await stack.db.admin.query(
      `select count(*)::int as n from app.membership m join auth."user" u on u.id = m.user_id
        where u.email = 'other@example.test' and m.brand_id = $1`,
      [brandB],
    )
    expect(m.rows[0].n).toBe(0)
  })

  it('refuses a token used once already, and one nobody made', async () => {
    const token = await invite('meera@example.test', brandB, 'viewer')
    // already a member of brand B: refused, and the invite stays usable for no one else
    expect((await accept(meera, token)).status).toBe(409)
    const fresh = await invite('other@example.test', brandB, 'viewer')
    expect((await accept(other, fresh)).status).toBe(200)
    expect((await accept(other, fresh)).status).toBe(404)
    expect((await accept(meera, 'x'.repeat(43))).status).toBe(404)
  })

  it('needs a signed-in, enrolled person', async () => {
    const token = await invite('meera@example.test', brandA, 'viewer')
    expect((await accept(stack.newClient(), token)).status).toBe(401)
  })
})
