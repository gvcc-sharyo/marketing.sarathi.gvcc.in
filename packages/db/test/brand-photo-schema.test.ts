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
    kind: string
  }> = {},
) =>
  c.query(
    `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source, source_host, kind)
     values ($1, $2, '\\x89504e47'::bytea, $3, $4, $5, $6, $7, 'Title', $8, $9, $10, $11, $12) returning id`,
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
      over.kind ?? 'photo',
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
      // A retired photo may be deleted (the core refuses one a post still shows); an active one may not.
      const live = (await photo(c, A, { sha: '9'.repeat(64) })).rows[0].id
      await c.query('savepoint d')
      expect(await code(() => c.query('delete from app.brand_photo where id = $1', [live]))).toBe('P0001')
      await c.query('rollback to savepoint d')
      await c.query('savepoint r')
      expect((await c.query('delete from app.brand_photo where id = $1', [active])).rowCount).toBe(1)
      await c.query('rollback to savepoint r')
      const cand = (await photo(c, A, { status: 'candidate', sha: 'f'.repeat(64), subject: '', alt: '' }))
        .rows[0].id
      expect((await c.query('delete from app.brand_photo where id = $1', [cand])).rowCount).toBe(1)
    })
  })

  it('lets a photo move only candidate to active and active to retired, and a retired one never change', async () => {
    await inTx(A, async (c) => {
      const cand = (await photo(c, A, { status: 'candidate', sha: '1'.repeat(64), subject: '', alt: '' }))
        .rows[0].id
      const act = (await photo(c, A, { sha: '2'.repeat(64) })).rows[0].id
      const gone = (await photo(c, A, { sha: '3'.repeat(64) })).rows[0].id
      await c.query("update app.brand_photo set status = 'retired' where id = $1", [gone])
      const attempts: [string, string][] = [
        [`update app.brand_photo set status = 'retired' where id = '${cand}'`, 'candidate to retired'],
        [`update app.brand_photo set status = 'candidate' where id = '${act}'`, 'active to candidate'],
        [`update app.brand_photo set status = 'active' where id = '${gone}'`, 'retired to active'],
        [`update app.brand_photo set subject = 'x' where id = '${gone}'`, 'words of a retired photo'],
      ]
      for (const [sql, what] of attempts) {
        await c.query('savepoint t')
        expect(await code(() => c.query(sql)), what).toBe('P0001')
        await c.query('rollback to savepoint t')
      }
      await c.query(`update app.brand_photo set status = 'active', subject = 'S', alt = 'A' where id = $1`, [
        cand,
      ])
    })
  })

  it('stores each picture once per brand, hides it from another brand, and never changes it', async () => {
    const sha = 'a'.repeat(64)
    await inTx(A, async (c) => {
      await c.query(`insert into app.post_picture (brand_id, sha256, svg) values ($1, $2, '<svg/>')`, [
        A,
        sha,
      ])
      await c.query('savepoint d')
      expect(
        await code(() =>
          c.query(`insert into app.post_picture (brand_id, sha256, svg) values ($1, $2, '<svg/>')`, [A, sha]),
        ),
      ).toBe('23505')
      await c.query('rollback to savepoint d')
      await c.query('savepoint w')
      expect(
        await code(() =>
          c.query(`insert into app.post_picture (brand_id, sha256, svg) values ($1, $2, '<svg/>')`, [B, sha]),
        ),
      ).toBe('42501')
      await c.query('rollback to savepoint w')
      await c.query('savepoint u')
      expect(await code(() => c.query(`update app.post_picture set svg = 'x'`))).toBe('42501')
      await c.query('rollback to savepoint u')
    })
    await inTx(B, async (c) => {
      expect((await c.query('select 1 from app.post_picture')).rowCount).toBe(0)
    })
  })

  it('keeps one image host per brand, lower case with a dot, and only that brand sees it', async () => {
    await inTx(A, async (c) => {
      await c.query(`insert into app.brand_image_host (brand_id, host) values ($1, 'pub-1.r2.dev')`, [A])
      for (const host of ['PUB.R2.DEV', 'nodot']) {
        await c.query('savepoint h')
        expect(await code(() => c.query(`update app.brand_image_host set host = $1`, [host])), host).toBe(
          '23514',
        )
        await c.query('rollback to savepoint h')
      }
      await c.query(`update app.brand_image_host set host = 'cdn.example.com'`)
    })
    await inTx(B, async (c) => {
      expect((await c.query('select 1 from app.brand_image_host')).rowCount).toBe(0)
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

  it('holds a finished picture up to 3 MB with no product, and a photo only up to 1.5 MB with one (migration 0036)', async () => {
    await inTx(A, async (c) => {
      expect(
        (await photo(c, A, { kind: 'finished', size: 3_145_728, subject: '', sha: SHA2 })).rows[0].id,
      ).toBeTruthy()
    })
    await inTx(A, async (c) =>
      expect(await code(() => photo(c, A, { kind: 'finished', size: 3_145_729 }))).toBe('23514'),
    )
    await inTx(A, async (c) =>
      expect(await code(() => photo(c, A, { kind: 'photo', size: 1_572_865 }))).toBe('23514'),
    )
    await inTx(A, async (c) => expect(await code(() => photo(c, A, { subject: '' }))).toBe('23514'))
    // A finished picture still needs its description, and is never found on a website or left waiting.
    await inTx(A, async (c) =>
      expect(await code(() => photo(c, A, { kind: 'finished', subject: '', alt: '' }))).toBe('23514'),
    )
    await inTx(A, async (c) =>
      expect(await code(() => photo(c, A, { kind: 'finished', status: 'candidate', subject: '' }))).toBe(
        '23514',
      ),
    )
    await inTx(A, async (c) =>
      expect(
        await code(() =>
          photo(c, A, { kind: 'finished', source: 'imported', host: 'a.example', subject: '' }),
        ),
      ).toBe('23514'),
    )
    await inTx(A, async (c) => expect(await code(() => photo(c, A, { kind: 'poster' }))).toBe('23514'))
  })

  it('keeps the kind out of the app role update rights, and the kind of every older photo is photo', async () => {
    await inTx(A, async (c) => {
      const made = await photo(c, A, { sha: SHA1 })
      expect(
        (await c.query('select kind from app.brand_photo where id = $1', [made.rows[0].id])).rows[0].kind,
      ).toBe('photo')
      expect(
        await code(() =>
          c.query(`update app.brand_photo set kind = 'finished' where id = $1`, [made.rows[0].id]),
        ),
      ).toBe('42501')
    })
  })

  it('takes migration 0036 off alone: finished pictures go, the photos and their limits stay', async () => {
    const own = await createTestDatabase()
    try {
      await seedBrand(own, A, 'brand-a')
      const client = new pg.Client({ connectionString: own.urlFor('app') })
      await client.connect()
      await client.query('begin')
      await client.query("select set_config('app.brand_id', $1, true)", [A])
      await photo(client, A, { sha: SHA1 })
      await photo(client, A, { kind: 'finished', subject: '', sha: SHA2 })
      await client.query('commit')
      await client.end()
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
        `select count(*)::int as n,
                (select count(*)::int from information_schema.columns where table_name = 'brand_photo' and column_name = 'kind') as kind
           from app.brand_photo`,
      )
      expect(left.rows[0]).toEqual({ n: 1, kind: 0 })
    } finally {
      await own.drop()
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
        count: 2,
      })
      const left = await own.admin.query(
        `select (select count(*)::int from pg_tables where schemaname = 'app' and tablename in ('brand_photo','photo_import','post_picture','brand_image_host')) as tables,
                (select count(*)::int from pg_proc where proname = 'brands_with_photo_imports') as fns`,
      )
      expect(left.rows[0]).toEqual({ tables: 0, fns: 0 })
    } finally {
      await own.drop()
    }
  })
})
