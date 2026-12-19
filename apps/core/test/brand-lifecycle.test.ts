import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

const PASSWORD = 'correct horse battery'

// The platform owner can close a business that is not active, open it again, and hand it to another person.
describe('closing, reopening and handing over a business', () => {
  let stack: Stack
  let brandA: string
  let brandB: string
  let owner: TestClient
  let adminA: TestClient

  beforeAll(async () => {
    stack = await createStack({ realAudit: true })
    brandA = await addBrand(stack, 'brand-a')
    brandB = await addBrand(stack, 'brand-b')
    await addUser(stack, { email: 'owner@example.test', password: PASSWORD, platformOwner: true })
    await addUser(stack, { email: 'admin-a@example.test', password: PASSWORD, role: 'brand_admin', brandId: brandA })
    owner = (await enrolledClient(stack, 'owner@example.test', PASSWORD)).client
    adminA = (await enrolledClient(stack, 'admin-a@example.test', PASSWORD)).client
  })
  afterAll(async () => stack?.close())

    const at = (id: string, rest: string) => `/api/v1/brands/${id}/${rest}`
    let target: string
    let newAdmin: string

    beforeAll(async () => {
      target = await addBrand(stack, 'brand-closing')
      await addUser(stack, {
        email: 'old-admin@example.test',
        password: PASSWORD,
        role: 'brand_admin',
        brandId: target,
      })
      await addUser(stack, {
        email: 'New-Admin@example.test',
        password: PASSWORD,
        role: 'viewer',
        brandId: brandB,
      })
      newAdmin = (
        await stack.db.admin.query<{ id: string }>(
          "select id from auth.\"user\" where lower(email) = 'new-admin@example.test'",
        )
      ).rows[0]!.id
    })

    const statusOf = async (id: string) =>
      (await stack.db.admin.query<{ status: string }>('select status from app.brand where id = $1', [id])).rows[0]!
        .status

    it('closes a business that is not active, keeps its data, and says so in the audit log', async () => {
      const res = await owner.request('POST', at(target, 'close'))
      expect(res.status).toBe(200)
      expect(await statusOf(target)).toBe('closed')
      const log = await stack.db.admin.query(
        "select action from audit.log where chain_key = $1 and action = 'brand.closed'",
        [target],
      )
      expect(log.rows).toHaveLength(1)
      expect((await owner.request('POST', at(target, 'close'))).json.error.code).toBe('already_closed')
    })

    it('pauses a business and makes it active again, and says so in the audit log', async () => {
    // Closed by the test before; here it is a running business, and it goes back to closed afterwards.
    await stack.db.admin.query("update app.brand set status = 'onboarding' where id = $1", [target])
    expect((await owner.request('POST', at(target, 'pause'))).status).toBe(200)
    expect(await statusOf(target)).toBe('paused')
    expect((await owner.request('POST', at(target, 'pause'))).json.error.code).toBe('unchanged')
    expect((await owner.request('POST', at(target, 'activate'))).status).toBe(200)
    expect(await statusOf(target)).toBe('active')
    const log = await stack.db.admin.query(
      "select action from audit.log where chain_key = $1 and action in ('brand.paused', 'brand.activated') order by seq",
      [target],
    )
    expect(log.rows.map((r) => r.action)).toEqual(['brand.paused', 'brand.activated'])
    await stack.db.admin.query("update app.brand set status = 'closed' where id = $1", [target])
  })

  it('refuses to close an active business, and a business that does not exist', async () => {
      await stack.db.admin.query("update app.brand set status = 'active' where id = $1", [brandB])
      expect((await owner.request('POST', at(brandB, 'close'))).json.error.code).toBe('brand_active')
      expect(await statusOf(brandB)).toBe('active')
      await stack.db.admin.query("update app.brand set status = 'onboarding' where id = $1", [brandB])
      expect((await owner.request('POST', at(crypto.randomUUID(), 'close'))).status).toBe(404)
    })

    it('opens a closed business again, paused', async () => {
      expect((await owner.request('POST', at(target, 'reopen'))).status).toBe(200)
      expect(await statusOf(target)).toBe('paused')
      expect((await owner.request('POST', at(target, 'reopen'))).json.error.code).toBe('not_closed')
    })

    it('hands a business to another person: they become admin, everyone else loses access', async () => {
      const res = await owner.request('POST', at(target, 'hand-over'), { body: { email: 'new-admin@example.test' } })
      expect(res.status).toBe(200)
      expect(res.json).toMatchObject({ newAdmin, peopleRemoved: 1 })
      const rows = await stack.db.admin.query(
        'select user_id, role from app.membership where brand_id = $1',
        [target],
      )
      expect(rows.rows).toEqual([{ user_id: newAdmin, role: 'brand_admin' }])
      // Their other business is untouched.
      const other = await stack.db.admin.query('select 1 from app.membership where brand_id = $1 and user_id = $2', [
        brandB,
        newAdmin,
      ])
      expect(other.rows).toHaveLength(1)
      const log = await stack.db.admin.query(
        "select detail from audit.log where chain_key = $1 and action = 'brand.handed_over'",
        [target],
      )
      expect(log.rows[0]!.detail).toMatchObject({ to: newAdmin, peopleRemoved: 1 })
    })

    it('says so when there is no account with that email, and leaves the business as it was', async () => {
      const res = await owner.request('POST', at(target, 'hand-over'), { body: { email: 'nobody@example.test' } })
      expect(res.status).toBe(404)
      expect(res.json.error.code).toBe('no_such_person')
      expect(
        (await stack.db.admin.query('select 1 from app.membership where brand_id = $1', [target])).rows,
      ).toHaveLength(1)
    })

    it('is for the platform owner only', async () => {
      for (const rest of ['close', 'reopen', 'hand-over', 'pause', 'activate']) {
        const res = await adminA.request('POST', at(brandA, rest), { body: { email: 'x@example.test' } })
        expect(res.status, rest).toBe(403)
      }
    })
})
