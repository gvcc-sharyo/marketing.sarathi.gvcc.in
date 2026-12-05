import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, type TestDatabase } from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
let db: TestDatabase

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  await seedBrand(db, A, 'brand-a')
  await db.admin.query('insert into app.approval_setting (brand_id) values ($1)', [A])
})
afterAll(async () => {
  await db?.drop()
})

const code = async (run: () => Promise<unknown>): Promise<string | null> =>
  run().then(
    () => null,
    (e: { code?: string }) => e.code ?? 'no_code',
  )

// Runs `fn` as the app role with the brand set, in a transaction that is rolled back.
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

describe('approval experience schema (migration 0034)', () => {
  it('gives a new brand bulk kinds of social_post only', async () => {
    const created = await db.admin.query("select app.create_brand('Bulk', 'bulk-brand') as id")
    const r = await db.admin.query('select bulk_kinds from app.approval_setting where brand_id = $1', [
      created.rows[0].id,
    ])
    expect(r.rows[0].bulk_kinds).toEqual(['social_post'])
  })

  it('allows social_post and article, and refuses anything else (a brief is never bulk)', async () => {
    await inTx(A, async (c) => {
      await c.query(
        "update app.approval_setting set bulk_kinds = array['social_post','article'] where brand_id = $1",
        [A],
      )
      await c.query("update app.approval_setting set bulk_kinds = '{}' where brand_id = $1", [A])
      await c.query('savepoint s')
      expect(
        await code(() =>
          c.query(
            "update app.approval_setting set bulk_kinds = array['strategy_brief'] where brand_id = $1",
            [A],
          ),
        ),
      ).toBe('23514')
      await c.query('rollback to savepoint s')
      expect(
        await code(() =>
          c.query(
            "update app.approval_setting set bulk_kinds = array['social_post','campaign'] where brand_id = $1",
            [A],
          ),
        ),
      ).toBe('23514')
    })
  })

  it('has post colours and the plan note, null by default, and the app role can set them', async () => {
    const r = await db.admin.query('select post_colours, auto_plan_note from app.brand where id = $1', [A])
    expect(r.rows[0]).toEqual({ post_colours: null, auto_plan_note: null })
    await inTx(A, async (c) => {
      await c.query('update app.brand set post_colours = $2::jsonb, auto_plan_note = $3 where id = $1', [
        A,
        JSON.stringify({ background: '#112233', text: '#ffffff', accent: '#ff8800' }),
        'No brief yet.',
      ])
      const got = await c.query('select post_colours, auto_plan_note from app.brand where id = $1', [A])
      expect(got.rows[0].post_colours.background).toBe('#112233')
      expect(got.rows[0].auto_plan_note).toBe('No brief yet.')
    })
  })
})
