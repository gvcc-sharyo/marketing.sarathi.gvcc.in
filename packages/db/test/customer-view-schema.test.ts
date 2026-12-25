import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, rollBackTo, type TestDatabase } from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
let db: TestDatabase

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  await seedBrand(db, A, 'brand-a')
  await seedBrand(db, B, 'brand-b')
})
afterAll(async () => {
  await db?.drop()
})

const code = async (run: () => Promise<unknown>): Promise<string | null> =>
  run().then(
    () => null,
    (e: { code?: string }) => e.code ?? 'no_code',
  )

async function inTx<T>(brand: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: db.urlFor('app') })
  await client.connect()
  try {
    await client.query('begin')
    await client.query("select set_config('app.brand_id', $1, true)", [brand])
    return await fn(client)
  } finally {
    await client.query('rollback').catch(() => undefined)
    await client.end()
  }
}

describe('self-serve flag', () => {
  it('is false for a brand made the usual way', async () => {
    const r = await db.admin.query('select self_serve from app.brand where id = $1', [A])
    expect(r.rows[0].self_serve).toBe(false)
  })
})

describe('service catalogue', () => {
  it('holds the eight services in order', async () => {
    const r = await db.admin.query('select key from app.service order by sort')
    expect(r.rows.map((x) => x.key)).toEqual([
      'seo',
      'geo',
      'aeo',
      'meta',
      'google',
      'linkedin',
      'x',
      'content',
    ])
  })
  it('can be read by the app role but not changed', async () => {
    await inTx(A, async (c) => {
      expect((await c.query('select count(*)::int as n from app.service')).rows[0].n).toBe(8)
      expect(
        await code(() => c.query("insert into app.service (key, name, plain, sort) values ('z','Z','z',9)")),
      ).toBe('42501')
    })
  })
})

describe('bought services', () => {
  it('belong to one brand and are invisible to another', async () => {
    await db.admin.query(
      "insert into app.brand_service (brand_id, service_key, state) values ($1, 'seo', 'working')",
      [A],
    )
    expect(
      await inTx(
        A,
        async (c) => (await c.query('select count(*)::int as n from app.brand_service')).rows[0].n,
      ),
    ).toBe(1)
    expect(
      await inTx(
        B,
        async (c) => (await c.query('select count(*)::int as n from app.brand_service')).rows[0].n,
      ),
    ).toBe(0)
  })
  it('refuses a second row for the same brand and service', async () => {
    expect(
      await code(() =>
        db.admin.query("insert into app.brand_service (brand_id, service_key) values ($1, 'seo')", [A]),
      ),
    ).toBe('23505')
  })
  it('refuses an unknown service and an unknown state', async () => {
    expect(
      await code(() =>
        db.admin.query("insert into app.brand_service (brand_id, service_key) values ($1, 'nope')", [A]),
      ),
    ).toBe('23503')
    expect(
      await code(() =>
        db.admin.query(
          "insert into app.brand_service (brand_id, service_key, state) values ($1, 'geo', 'bad')",
          [A],
        ),
      ),
    ).toBe('23514')
  })
  it('lets the app role write only inside its own brand', async () => {
    await inTx(B, async (c) => {
      await c.query("insert into app.brand_service (brand_id, service_key) values ($1, 'geo')", [B])
      expect(
        await code(() =>
          c.query("insert into app.brand_service (brand_id, service_key) values ($1, 'meta')", [A]),
        ),
      ).toBe('42501')
    })
  })
})

describe('down migration', () => {
  it('removes the tables and the column', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 39)
      const left = await own.admin.query(
        `select to_regclass('app.brand_service') as a, to_regclass('app.service') as b`,
      )
      expect(left.rows[0]).toEqual({ a: null, b: null })
      const col = await own.admin.query(
        `select 1 from information_schema.columns where table_schema = 'app' and table_name = 'brand' and column_name = 'self_serve'`,
      )
      expect(col.rowCount).toBe(0)
    } finally {
      await own.drop()
    }
  })
})
