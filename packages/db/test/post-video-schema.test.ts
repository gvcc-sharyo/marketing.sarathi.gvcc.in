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

const insert = (c: pg.Client, brand: string, sha: string, mime: string, length: number, bytes: Buffer) =>
  c.query(
    `insert into app.post_video (brand_id, sha256, media_type, byte_length, bytes) values ($1, $2, $3, $4, $5)`,
    [brand, sha, mime, length, bytes],
  )

describe('post_video', () => {
  const sha = 'b'.repeat(64)
  const bytes = Buffer.from('0000001866747970', 'hex')

  it('stores a video once per brand and another brand cannot see or write it', async () => {
    await inTx(A, async (c) => {
      await insert(c, A, sha, 'video/mp4', bytes.length, bytes)
      await c.query('savepoint d')
      expect(await code(() => insert(c, A, sha, 'video/mp4', bytes.length, bytes))).toBe('23505')
      await c.query('rollback to savepoint d')
      await c.query('savepoint w')
      expect(await code(() => insert(c, B, 'c'.repeat(64), 'video/mp4', bytes.length, bytes))).toBe('42501')
      await c.query('rollback to savepoint w')
    })
    await inTx(B, async (c) => {
      expect((await c.query('select 1 from app.post_video')).rowCount).toBe(0)
    })
  })

  it('refuses an unknown media type', async () => {
    await inTx(A, async (c) => {
      expect(await code(() => insert(c, A, sha, 'video/x-flv', bytes.length, bytes))).toBe('23514')
    })
  })

  it('refuses a byte_length that differs from the bytes, and an empty video', async () => {
    await inTx(A, async (c) => {
      await c.query('savepoint a')
      expect(await code(() => insert(c, A, sha, 'video/webm', bytes.length + 1, bytes))).toBe('23514')
      await c.query('rollback to savepoint a')
      expect(await code(() => insert(c, A, sha, 'video/webm', 0, Buffer.alloc(0)))).toBe('23514')
    })
  })

  it('never lets the app role change or delete a stored video', async () => {
    await inTx(A, async (c) => {
      await insert(c, A, sha, 'video/quicktime', bytes.length, bytes)
      await c.query('savepoint u')
      expect(await code(() => c.query(`update app.post_video set media_type = 'video/mp4'`))).toBe('42501')
      await c.query('rollback to savepoint u')
      expect(await code(() => c.query(`delete from app.post_video`))).toBe('42501')
    })
  })

  it('comes off cleanly: the table is gone after rolling back to 0037', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 37)
      const left = await own.admin.query(`select to_regclass('app.post_video') as t`)
      expect(left.rows[0].t).toBeNull()
    } finally {
      await own.drop()
    }
  })
})
