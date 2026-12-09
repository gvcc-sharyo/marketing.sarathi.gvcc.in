import pg from 'pg'
import { runner } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, type TestDatabase } from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const SHA1 = 'a'.repeat(64)
const SHA2 = 'b'.repeat(64)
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

const photo = (
  c: pg.Client,
  brand: string,
  over: Partial<{
    status: string
    sha: string
    size: number
    mime: string
    w: number
    h: number
    subject: string
    alt: string
    source: string
    host: string | null
  }> = {},
) =>
  c.query(
    `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source, source_host)
     values ($1, $2, '\\x89504e47'::bytea, $3, $4, $5, $6, $7, 'Title', $8, $9, $10, $11) returning id`,
    [
      brand,
      over.status ?? 'active',
      over.size ?? 1000,
      over.mime ?? 'image/png',
      over.w ?? 800,
      over.h ?? 600,
      over.sha ?? SHA1,
      over.alt ?? 'A bottle',
      over.subject ?? 'Water Marks Remover 1L',
      over.source ?? 'uploaded',
      over.host ?? null,
    ],
  )

describe('brand photo schema (migration 0035)', () => {
  it('stores a photo and refuses a bad status, type, size, hash, source or an active photo without words', async () => {
    await inTx(A, async (c) => {
      expect(await code(() => photo(c, A))).toBeNull()
      const bad: [string, Parameters<typeof photo>[2]][] = [
        ['status', { status: 'deleted', sha: SHA2 }],
        ['type', { mime: 'image/svg+xml', sha: SHA2 }],
        ['too big', { size: 1_572_865, sha: SHA2 }],
        ['empty', { size: 0, sha: SHA2 }],
        ['too small', { w: 100, sha: SHA2 }],
        ['too wide', { w: 9000, sha: SHA2 }],
        ['hash', { sha: 'xyz' }],
        ['source', { source: 'scraped', sha: SHA2 }],
        ['imported with no host', { source: 'imported', sha: SHA2 }],
        ['uploaded with a host', { host: '11oils.com', sha: SHA2 }],
        ['active with no subject', { subject: '', sha: SHA2 }],
        ['active with no description', { alt: '', sha: SHA2 }],
      ]
      for (const [name, over] of bad) {
        await c.query('savepoint s')
        expect(await code(() => photo(c, A, over)), name).toBe('23514')
        await c.query('rollback to savepoint s')
      }
      // A candidate may wait for its words.
      expect(
        await code(() =>
          photo(c, A, {
            status: 'candidate',
            subject: '',
            alt: '',
            sha: SHA2,
            source: 'imported',
            host: '11oils.com',
          }),
        ),
      ).toBeNull()
    })
  })

  it('keeps one live photo per brand and content, lets a retired one be added again, and lets another brand have the same', async () => {
    await inTx(A, async (c) => {
      await photo(c, A)
      await c.query('savepoint s')
      expect(await code(() => photo(c, A))).toBe('23505')
      await c.query('rollback to savepoint s')
      await c.query('savepoint s2')
      expect(await code(() => photo(c, A, { status: 'candidate', subject: '', alt: '' }))).toBe('23505')
      await c.query('rollback to savepoint s2')
    })
    await inTx(A, async (c) => {
      await photo(c, A, { status: 'retired' })
      expect(await code(() => photo(c, A))).toBeNull()
    })
    await db.admin.query(
      `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
       values ($1, 'active', '\\x89504e47', 4, 'image/png', 800, 600, $2, 't', 'a', 's', 'uploaded')`,
      [B, SHA1],
    )
  })

  it('hides another brand and refuses writing into it (forced row security)', async () => {
    await db.admin.query(
      `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
       values ($1, 'active', '\\x89504e47', 4, 'image/png', 800, 600, $2, 't', 'a', 's', 'uploaded')`,
      [B, SHA2],
    )
    await inTx(A, async (c) => {
      const rows = (await c.query('select brand_id from app.brand_photo')).rows
      expect(rows.every((r) => r.brand_id === A)).toBe(true)
      await c.query('savepoint s')
      expect(await code(() => photo(c, B, { sha: 'c'.repeat(64) }))).toBe('42501')
      await c.query('rollback to savepoint s')
      const gone = await c.query('update app.brand_photo set subject = $1 where brand_id = $2', ['x', B])
      expect(gone.rowCount).toBe(0)
    })
  })

  it('lets the app change only the words and the status, never the picture; and delete only a candidate', async () => {
    await inTx(A, async (c) => {
      const active = (await photo(c, A, { sha: 'd'.repeat(64) })).rows[0].id
      await c.query('update app.brand_photo set subject = $1, alt = $2, title = $3 where id = $4', [
        'S',
        'A',
        'T',
        active,
      ])
      await c.query("update app.brand_photo set status = 'retired', decided_at = now() where id = $1", [
        active,
      ])
      for (const col of ['bytes', 'sha256', 'mime', 'width', 'size_bytes', 'brand_id', 'source_url']) {
        await c.query('savepoint s')
        const value =
          col === 'bytes'
            ? "'\\x00'::bytea"
            : col === 'sha256'
              ? `'${'e'.repeat(64)}'`
              : col === 'mime'
                ? "'image/jpeg'"
                : col === 'brand_id'
                  ? `'${B}'`
                  : col === 'source_url'
                    ? "'https://x'"
                    : '500'
        expect(
          await code(() => c.query(`update app.brand_photo set ${col} = ${value} where id = $1`, [active])),
          col,
        ).toBe('42501')
        await c.query('rollback to savepoint s')
      }
      await c.query('savepoint d')
      expect(await code(() => c.query('delete from app.brand_photo where id = $1', [active]))).toBe('P0001')
      await c.query('rollback to savepoint d')
      const cand = (await photo(c, A, { status: 'candidate', sha: 'f'.repeat(64), subject: '', alt: '' }))
        .rows[0].id
      expect((await c.query('delete from app.brand_photo where id = $1', [cand])).rowCount).toBe(1)
    })
  })

  it('keeps one open import per brand, and finds the brands with a waiting import through a definer function', async () => {
    await inTx(A, async (c) => {
      const add = (status: string) =>
        c.query(
          `insert into app.photo_import (brand_id, url, status) values ($1, 'https://11oils.com/p', $2)`,
          [A, status],
        )
      await add('requested')
      await c.query('savepoint s')
      expect(await code(() => add('working'))).toBe('23505')
      await c.query('rollback to savepoint s')
      expect(await code(() => add('garbage'))).toBe('23514')
      await c.query('rollback to savepoint s')
      await c.query("update app.photo_import set status = 'done', finished_at = now() where brand_id = $1", [
        A,
      ])
      expect(await code(() => add('requested'))).toBeNull()
    })
    await db.admin.query(
      `insert into app.photo_import (brand_id, url, status) values ($1, 'https://x.example/p', 'requested')`,
      [B],
    )
    const app = new pg.Client({ connectionString: db.urlFor('app') })
    await app.connect()
    try {
      const found = (await app.query('select app.brands_with_photo_imports() as id')).rows.map((r) => r.id)
      expect(found).toEqual([B])
    } finally {
      await app.end()
    }
  })

  it('comes off cleanly: the tables and the function are gone, nothing else changes', async () => {
    const own = await createTestDatabase()
    try {
      await runner({
        databaseUrl: own.urlFor('migration'),
        dir: new URL('../migrations', import.meta.url).pathname,
        migrationsTable: 'pgmigrations',
        migrationsSchema: 'public',
        createSchema: false,
        log: () => undefined,
        direction: 'down',
        count: 1,
      })
      const left = await own.admin.query(
        `select (select count(*)::int from pg_tables where schemaname = 'app' and tablename in ('brand_photo','photo_import')) as tables,
                (select count(*)::int from pg_proc where proname = 'brands_with_photo_imports') as fns`,
      )
      expect(left.rows[0]).toEqual({ tables: 0, fns: 0 })
    } finally {
      await own.drop()
    }
  })
})
