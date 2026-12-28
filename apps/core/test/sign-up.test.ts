import { TERMS_VERSION } from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { slugOf, siteOf } from '../src/auth/sign-up.ts'
import { addBrand, addUser, enrolledClient, createStack, type Stack } from './support.ts'

const good = {
  businessName: 'Greenleaf Organics',
  siteUrl: 'greenleaf.example',
  name: 'Meera Rao',
  email: 'meera@greenleaf.example',
  password: 'a-long-enough-password',
}

describe('address names and websites', () => {
  it('make a plain address name from any business name', () => {
    expect(slugOf('Greenleaf Organics')).toBe('greenleaf-organics')
    expect(slugOf('  Café & Co.  ')).toBe('cafe-co')
    expect(slugOf('A')).toBe('business-a')
    expect(slugOf('日本')).toBe('business')
    expect(slugOf('x'.repeat(80)).length).toBeLessThanOrEqual(50)
  })
  it('accept a bare website, keep https, and refuse what is not a website', () => {
    expect(siteOf('greenleaf.example')).toBe('https://greenleaf.example')
    expect(siteOf(' https://www.greenleaf.example/shop ')).toBe('https://www.greenleaf.example/shop')
    for (const bad of [
      'javascript:alert(1)',
      'ftp://greenleaf.example',
      'localhost',
      'https://user:pw@greenleaf.example',
      'not a site',
    ]) {
      expect(() => siteOf(bad), bad).toThrow()
    }
  })
})

describe('self-serve sign-up, closed', () => {
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({})
  })
  afterAll(async () => stack?.close())
  it('refuses with a plain reason and makes nothing while it is not open', async () => {
    const res = await stack.newClient().request('POST', '/api/v1/sign-up', { body: good })
    expect(res.status).toBe(403)
    expect(res.json.error.code).toBe('sign_up_closed')
    const count = await stack.db.admin.query('select count(*)::int as n from app.brand')
    expect(count.rows[0].n).toBe(0)
  })
})

describe('self-serve sign-up, open', () => {
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({ signUp: true, realAudit: true })
  })
  afterAll(async () => stack?.close())

  it('makes the account, the business and the first membership, and the person can sign in and see the shop', async () => {
    const res = await stack.newClient().request('POST', '/api/v1/sign-up', { body: good })
    expect(res.status).toBe(201)
    const brandId = res.json.brandId as string
    const brand = await stack.db.admin.query(
      'select name, slug, self_serve, kind, site_url from app.brand where id = $1',
      [brandId],
    )
    expect(brand.rows[0]).toEqual({
      name: 'Greenleaf Organics',
      slug: 'greenleaf-organics',
      self_serve: true,
      kind: 'customer',
      site_url: 'https://greenleaf.example',
    })
    const member = await stack.db.admin.query(
      `select m.role from app.membership m join auth."user" u on u.id = m.user_id where m.brand_id = $1 and u.email = $2`,
      [brandId, good.email],
    )
    expect(member.rows.map((r) => r.role)).toEqual(['brand_admin'])
    const settings = await stack.db.admin.query('select 1 from app.approval_setting where brand_id = $1', [
      brandId,
    ])
    expect(settings.rowCount).toBe(1)
    const entry = await stack.db.admin.query(
      `select action from audit.log where chain_key = $1 and action = 'auth.signed_up'`,
      [brandId],
    )
    expect(entry.rows).toEqual([{ action: 'auth.signed_up' }])
    // who accepted which wording, and when, stays in the log that cannot be edited
    const accepted = await stack.db.admin.query(
      `select entry::text as entry from audit.log e, lateral (select to_jsonb(e) as entry) j
        where chain_key = $1 and action = 'auth.signed_up'`,
      [brandId],
    )
    expect(accepted.rows[0].entry).toContain(TERMS_VERSION)
    const { client } = await enrolledClient(stack, good.email, good.password)
    const shop = await client.request('GET', `/api/v1/brands/${brandId}/shop`)
    expect(shop.status).toBe(200)
    expect(shop.json.brandName).toBe('Greenleaf Organics')
    expect(shop.json.selfServe).toBe(true)
  })

  it('gives a second business of the same name its own address name, and refuses a taken email without leaving anything behind', async () => {
    const other = { ...good, email: 'ravi@greenleaf.example', name: 'Ravi' }
    const res = await stack.newClient().request('POST', '/api/v1/sign-up', { body: other })
    expect(res.status).toBe(201)
    const slug = await stack.db.admin.query('select slug from app.brand where id = $1', [res.json.brandId])
    expect(slug.rows[0].slug).toMatch(/^greenleaf-organics-[0-9a-f]{4}$/)
    const before = await stack.db.admin.query('select count(*)::int as n from app.brand')
    const dup = await stack
      .newClient()
      .request('POST', '/api/v1/sign-up', { body: { ...good, businessName: 'Another' } })
    expect(dup.status).toBe(409)
    expect(dup.json.error.code).toBe('account_exists')
    const after = await stack.db.admin.query('select count(*)::int as n from app.brand')
    expect(after.rows[0].n).toBe(before.rows[0].n)
  })

  it('refuses a short password, a bad website, an unknown field, and a request from another site', async () => {
    const post = (body: object, origin?: string | null) =>
      stack.newClient().request('POST', '/api/v1/sign-up', origin === undefined ? { body } : { body, origin })
    expect((await post({ ...good, email: 'a@x.example', password: 'short' })).status).toBe(400)
    expect((await post({ ...good, email: 'b@x.example', siteUrl: 'javascript:alert(1)' })).status).toBe(400)
    expect((await post({ ...good, email: 'c@x.example', role: 'owner' })).status).toBe(400)
    expect((await post({ ...good, email: 'd@x.example' }, 'https://evil.example')).status).toBe(403)
    const users = await stack.db.admin.query(
      `select count(*)::int as n from auth."user" where email like '%@x.example'`,
    )
    expect(users.rows[0].n).toBe(0)
  })

  it('counts every attempt from one address and stops after a few', async () => {
    let last = 0
    for (let i = 0; i < 8; i += 1) {
      const res = await stack.newClient().request('POST', '/api/v1/sign-up', {
        body: { ...good, email: `bulk${i}@y.example`, businessName: `Bulk ${i}` },
      })
      last = res.status
    }
    expect(last).toBe(429)
  })
})

describe('a customer adding another business', () => {
  let stack: Stack
  let client: Awaited<ReturnType<typeof enrolledClient>>['client']
  beforeAll(async () => {
    stack = await createStack({ signUp: true, realAudit: true })
    const first = await stack.newClient().request('POST', '/api/v1/sign-up', { body: good })
    expect(first.status).toBe(201)
    client = (await enrolledClient(stack, good.email, good.password)).client
  })
  afterAll(async () => stack?.close())
  const add = (client: Awaited<ReturnType<typeof enrolledClient>>['client'], body: object) =>
    client.request('POST', '/api/v1/account/businesses', { body })

  it('makes a second business for the same person, with them as its admin, and audits it', async () => {
    const res = await add(client, { businessName: 'Greenleaf Cafe', siteUrl: 'greenleaf-cafe.example' })
    expect(res.status).toBe(201)
    const brandId = res.json.brandId as string
    const brand = await stack.db.admin.query(
      'select name, self_serve, site_url from app.brand where id = $1',
      [brandId],
    )
    expect(brand.rows[0]).toEqual({
      name: 'Greenleaf Cafe',
      self_serve: true,
      site_url: 'https://greenleaf-cafe.example',
    })
    const member = await stack.db.admin.query(
      `select m.role from app.membership m join auth."user" u on u.id = m.user_id where m.brand_id = $1 and u.email = $2`,
      [brandId, good.email],
    )
    expect(member.rows.map((r) => r.role)).toEqual(['brand_admin'])
    const log = await stack.db.admin.query(
      `select detail from audit.log where chain_key = $1 and action = 'brand.created'`,
      [brandId],
    )
    expect(log.rows[0].detail).toMatchObject({ selfServe: true, addedByCustomer: true })
    const list = await client.request('GET', '/api/v1/account/businesses')
    expect(list.json.items.map((b: { name: string }) => b.name).sort()).toEqual([
      'Greenleaf Cafe',
      'Greenleaf Organics',
    ])
  })

  it('refuses a bad website, and anyone who is not a customer', async () => {
    expect((await add(client, { businessName: 'Bad Site', siteUrl: 'javascript:alert(1)' })).status).toBe(400)
    const staffBrand = await addBrand(stack, 'staff-run')
    await addUser(stack, {
      email: 'staff@example.test',
      password: 'a-long-enough-password',
      role: 'brand_admin',
      brandId: staffBrand,
    })
    const staff = (await enrolledClient(stack, 'staff@example.test', 'a-long-enough-password')).client
    const res = await add(staff, { businessName: 'Staff Try', siteUrl: 'staff.example' })
    expect(res.status).toBe(403)
    expect(res.json.error.code).toBe('not_a_customer')
  })

  it('stops at ten businesses an account', async () => {
    let last = 201
    for (let i = 0; i < 10; i += 1) {
      last = (await add(client, { businessName: `Extra ${i}`, siteUrl: `extra${i}.example` })).status
    }
    expect(last).toBe(409)
  })
})

describe('adding a business while sign-up is closed', () => {
  it('is refused', async () => {
    const stack = await createStack({})
    try {
      const staffBrand = await addBrand(stack, 'staff-run')
      await addUser(stack, {
        email: 's@example.test',
        password: 'a-long-enough-password',
        role: 'brand_admin',
        brandId: staffBrand,
      })
      const client = (await enrolledClient(stack, 's@example.test', 'a-long-enough-password')).client
      const res = await client.request('POST', '/api/v1/account/businesses', {
        body: { businessName: 'Nope', siteUrl: 'nope.example' },
      })
      expect(res.status).toBe(403)
      expect(res.json.error.code).toBe('sign_up_closed')
    } finally {
      await stack.close()
    }
  })
})
