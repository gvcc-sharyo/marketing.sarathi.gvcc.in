import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, rollBackTo, versionRow, type TestDatabase } from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
let db: TestDatabase
let userA: string

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  await seedBrand(db, A, 'brand-a')
  await seedBrand(db, B, 'brand-b')
  userA = (await db.admin.query('select id from auth."user" where email = $1', ['brand-a@example.test']))
    .rows[0].id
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

// The approving decision a version needs before it may be approved (the hash it names is the version's own).
const approve = (c: pg.Client, brand: string, version: string, hash: string, by = userA) =>
  c.query(
    "insert into app.approval (brand_id, content_version_id, version_hash, hash_scheme, decision, decided_by) values ($1, $2, $3, 'cv1', 'approved', $4)",
    [brand, version, hash, by],
  )
async function toApproved(c: pg.Client, brand: string, version: string, hash: string, by = userA) {
  for (const to of ['in_checks', 'awaiting_approval'])
    await c.query('update app.content_version_state set state = $2 where content_version_id = $1', [
      version,
      to,
    ])
  await approve(c, brand, version, hash, by)
  await c.query("update app.content_version_state set state = 'approved' where content_version_id = $1", [
    version,
  ])
}

// An approved version of a post of the brand, as the app role.
async function approvedVersion(c: pg.Client, brand: string): Promise<{ item: string; version: string }> {
  const item = (
    await c.query("insert into app.content_item (brand_id, kind) values ($1, 'social_post') returning id", [
      brand,
    ])
  ).rows[0].id as string
  const v = versionRow(brand, item)
  const version = (
    await c.query(
      "insert into app.content_version (brand_id, content_item_id, number, payload_canonical, hash, hash_scheme, created_by_kind) values ($1, $2, 1, $3, $4, 'cv1', 'system') returning id",
      [brand, item, v.payload, v.hash],
    )
  ).rows[0].id as string
  await c.query(
    "insert into app.content_version_state (brand_id, content_version_id, state) values ($1, $2, 'draft')",
    [brand, version],
  )
  await toApproved(c, brand, version, v.hash)
  return { item, version }
}

const mark = (
  c: pg.Client,
  brand: string,
  ids: { item: string; version: string },
  link: string | null = null,
) =>
  c.query(
    'insert into app.manual_post (brand_id, content_item_id, content_version_id, posted_at, post_link, recorded_by) values ($1, $2, $3, now(), $4, $5) returning id',
    [brand, ids.item, ids.version, link, userA],
  )

describe('manual posting schema (0037)', () => {
  it('lets an approved version become posted (published) and go back, and nothing else new', async () => {
    await inTx(A, async (c) => {
      const ids = await approvedVersion(c, A)
      await c.query(
        "update app.content_version_state set state = 'published' where content_version_id = $1",
        [ids.version],
      )
      await c.query("update app.content_version_state set state = 'approved' where content_version_id = $1", [
        ids.version,
      ])
      await c.query('savepoint s')
      // Posted does not come from a version that still waits.
      const waiting = await approvedVersion(c, A)
      await c.query(
        "update app.content_version_state set state = 'superseded' where content_version_id = $1",
        [waiting.version],
      )
      expect(
        await code(() =>
          c.query("update app.content_version_state set state = 'published' where content_version_id = $1", [
            waiting.version,
          ]),
        ),
      ).toBe('23514')
    })
  })

  it('keeps a record of the posting, one live record per version, with the link as https only', async () => {
    await inTx(A, async (c) => {
      const ids = await approvedVersion(c, A)
      await mark(c, A, ids, 'https://www.instagram.com/p/abc/')
      await c.query('savepoint s')
      expect(await code(() => mark(c, A, ids))).toBe('23505')
      await c.query('rollback to savepoint s')
      const other = await approvedVersion(c, A)
      expect(await code(() => mark(c, A, other, 'http://insecure.example/x'))).toBe('23514')
      await c.query('rollback to savepoint s')
      expect(await code(() => mark(c, A, other, 'javascript:alert(1)'))).toBe('23514')
      await c.query('rollback to savepoint s')
      expect(await code(() => mark(c, A, other, 'https://a.example/' + 'x'.repeat(500)))).toBe('23514')
    })
  })

  it('allows only the undo columns to change, once, and never a delete', async () => {
    await inTx(A, async (c) => {
      const ids = await approvedVersion(c, A)
      const id = (await mark(c, A, ids)).rows[0].id as string
      await c.query('savepoint s')
      expect(
        await code(() =>
          c.query("update app.manual_post set post_link = 'https://x.example/' where id = $1", [id]),
        ),
      ).toBe('42501')
      await c.query('rollback to savepoint s')
      expect(await code(() => c.query('delete from app.manual_post where id = $1', [id]))).toBe('42501')
      await c.query('rollback to savepoint s')
      expect(
        await code(() => c.query('update app.manual_post set undone_at = now() where id = $1', [id])),
      ).toBe('23514')
      await c.query('rollback to savepoint s')
      await c.query('update app.manual_post set undone_at = now(), undone_by = $2 where id = $1', [id, userA])
      expect(
        await code(() => c.query('update app.manual_post set undone_by = $2 where id = $1', [id, userA])),
      ).not.toBeNull()
      await c.query('rollback to savepoint s')
      // After an undo the version may be marked again: a new row.
      await c.query('update app.manual_post set undone_at = now(), undone_by = $2 where id = $1', [id, userA])
      expect(await code(() => mark(c, A, ids))).toBeNull()
    })
  })

  it("shows one brand's records to that brand only", async () => {
    const ids = await inTx(A, async (c) => {
      const made = await approvedVersion(c, A)
      await mark(c, A, made)
      await c.query('commit')
      return made
    })
    void ids
    const seen = await inTx(B, (c) => c.query('select count(*)::int as n from app.manual_post'))
    expect(seen.rows[0].n).toBe(0)
    const mine = await inTx(A, (c) => c.query('select count(*)::int as n from app.manual_post'))
    expect(mine.rows[0].n).toBe(1)
  })

  it('comes off cleanly: the table is gone, posted versions are approved again, the two moves are gone', async () => {
    const own = await createTestDatabase()
    try {
      await seedBrand(own, A, 'brand-a')
      const client = new pg.Client({ connectionString: own.urlFor('migration') })
      await client.connect()
      await client.query('begin')
      await client.query("select set_config('app.brand_id', $1, true)", [A])
      const item = (
        await client.query(
          "insert into app.content_item (brand_id, kind) values ($1, 'social_post') returning id",
          [A],
        )
      ).rows[0].id
      const v = versionRow(A, item)
      const version = (
        await client.query(
          "insert into app.content_version (brand_id, content_item_id, number, payload_canonical, hash, hash_scheme, created_by_kind) values ($1, $2, 1, $3, $4, 'cv1', 'system') returning id",
          [A, item, v.payload, v.hash],
        )
      ).rows[0].id
      await client.query(
        "insert into app.content_version_state (brand_id, content_version_id, state) values ($1, $2, 'draft')",
        [A, version],
      )
      const own_user = (await own.admin.query('select id from auth."user" limit 1')).rows[0].id as string
      await toApproved(client, A, version, v.hash, own_user)
      await client.query(
        "update app.content_version_state set state = 'published' where content_version_id = $1",
        [version],
      )
      await client.query('commit')
      await client.end()
      await rollBackTo(own.urlFor('migration'), 36)
      const left = await own.admin.query(
        `select to_regclass('app.manual_post') as t,
                (select count(*)::int from app.version_state_transition where (from_state, to_state) in (('approved','published'),('published','approved'))) as moves,
                (select state::text from app.content_version_state where content_version_id = $1) as state`,
        [version],
      )
      expect(left.rows[0]).toEqual({ t: null, moves: 0, state: 'approved' })
    } finally {
      await own.drop()
    }
  })
})
