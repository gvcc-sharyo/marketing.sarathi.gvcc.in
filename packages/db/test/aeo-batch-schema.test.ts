import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, rollBackTo, type TestDatabase } from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
let db: TestDatabase
let reportA: string
let reportB: string

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  for (const [id, slug] of [
    [A, 'brand-a'],
    [B, 'brand-b'],
    [C, 'brand-c'],
  ] as const)
    await seedBrand(db, id, slug)
  const report = (brand: string) =>
    db.admin
      .query(
        `insert into app.site_report (brand_id, site_url, business_name, state) values ($1, 'https://x.example', 'X', 'ready') returning id`,
        [brand],
      )
      .then((r) => r.rows[0].id as string)
  reportA = await report(A)
  reportB = await report(B)
})
afterAll(async () => {
  await db?.drop()
})

const code = async (run: () => Promise<unknown>): Promise<string | null> =>
  run().then(
    () => null,
    (e: { code?: string }) => e.code ?? 'no_code',
  )

async function inTx<T>(brand: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: db.urlFor('app') })
  await client.connect()
  try {
    await client.query('begin')
    if (brand) await client.query("select set_config('app.brand_id', $1, true)", [brand])
    return await fn(client)
  } finally {
    await client.query('rollback').catch(() => undefined)
    await client.end()
  }
}

const newBatch = (c: pg.Client, brand: string, report: string, month = '2026-12-01') =>
  c.query(`insert into app.aeo_batch (brand_id, month, report_id) values ($1, $2, $3) returning id, state`, [
    brand,
    month,
    report,
  ])

describe('an answers batch', () => {
  it('starts working, for the first day of a month, from a report of the same business', async () => {
    const made = await inTx(A, (c) => newBatch(c, A, reportA))
    expect(made.rows[0].state).toBe('working')
    expect(await inTx(A, (c) => code(() => newBatch(c, A, reportA, '2026-12-15')))).toBe('23514')
    // A report of another business is not this business's report.
    expect(await inTx(A, (c) => code(() => newBatch(c, A, reportB)))).toBe('23503')
  })

  it('is ready only with its result, and failed or working without one', async () => {
    await inTx(A, async (c) => {
      const { id } = (await newBatch(c, A, reportA)).rows[0]
      expect(await code(() => c.query(`update app.aeo_batch set state = 'ready' where id = $1`, [id]))).toBe(
        '23514',
      )
    })
    await inTx(A, async (c) => {
      const { id } = (await newBatch(c, A, reportA)).rows[0]
      await c.query(`update app.aeo_batch set state = 'ready', result = '{}'::jsonb where id = $1`, [id])
      await c.query(`update app.aeo_batch set state = 'working' where id = $1`, [id]).then(
        () => expect.unreachable('a result with a working state'),
        (e: { code?: string }) => expect(e.code).toBe('23514'),
      )
    })
    expect(
      await inTx(A, (c) =>
        code(() =>
          c.query(
            `insert into app.aeo_batch (brand_id, month, report_id, failure) values ($1, '2026-12-01', $2, $3)`,
            [A, reportA, 'x'.repeat(301)],
          ),
        ),
      ),
    ).toBe('23514')
  })

  it('is seen only by its own business, and written only for it', async () => {
    await db.admin.query(
      `insert into app.aeo_batch (brand_id, month, report_id) values ($1, '2026-12-01', $2)`,
      [A, reportA],
    )
    expect((await inTx(A, (c) => c.query('select 1 from app.aeo_batch'))).rowCount).toBeGreaterThan(0)
    expect((await inTx(B, (c) => c.query('select 1 from app.aeo_batch'))).rowCount).toBe(0)
    expect((await inTx(null, (c) => c.query('select 1 from app.aeo_batch'))).rowCount).toBe(0)
    expect(await inTx(B, (c) => code(() => newBatch(c, A, reportA)))).toBe('42501')
  })
})

describe('which businesses get answers', () => {
  const service = (brand: string, key: string, state: string) =>
    db.admin.query(`insert into app.brand_service (brand_id, service_key, state) values ($1, $2, $3)`, [
      brand,
      key,
      state,
    ])
  const picked = () =>
    inTx(null, (c) => c.query<{ id: string }>('select app.brands_with_aeo() as id')).then((r) =>
      r.rows.map((x) => x.id),
    )

  it('names a customer business whose AEO service is set up or working, and only that', async () => {
    await db.admin.query(`update app.brand set kind = 'customer', status = 'active'`)
    await service(A, 'aeo', 'working')
    await service(B, 'seo', 'working')
    await service(C, 'aeo', 'paused')
    expect(await picked()).toEqual([A])
    await db.admin.query(
      `update app.brand_service set state = 'setting_up' where brand_id = $1 and service_key = 'aeo'`,
      [A],
    )
    expect(await picked()).toEqual([A])
    await db.admin.query(
      `update app.brand_service set state = 'ended' where brand_id = $1 and service_key = 'aeo'`,
      [A],
    )
    expect(await picked()).toEqual([])
  })

  it('leaves out a prospect, a business being closed and one with the service ended or paused', async () => {
    await db.admin.query(`update app.brand_service set state = 'working' where service_key = 'aeo'`)
    expect((await picked()).sort()).toEqual([A, C].sort())
    await db.admin.query(`update app.brand set kind = 'prospect' where id = $1`, [A])
    await db.admin.query(`update app.brand set status = 'offboarding' where id = $1`, [C])
    expect(await picked()).toEqual([])
  })
})

describe('down migration', () => {
  it('removes the table and the function', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 54)
      const table = await own.admin.query(`select to_regclass('app.aeo_batch') as t`)
      expect(table.rows[0].t).toBeNull()
      const fn = await own.admin.query(`select 1 from pg_proc where proname = 'brands_with_aeo'`)
      expect(fn.rowCount).toBe(0)
      const policy = await own.admin.query(
        `select 1 from pg_policies where tablename = 'brand_service' and policyname = 'definer_read_aeo_service'`,
      )
      expect(policy.rowCount).toBe(0)
    } finally {
      await own.drop()
    }
  })
})
