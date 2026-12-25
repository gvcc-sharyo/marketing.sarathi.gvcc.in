import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, rollBackTo, type TestDatabase } from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
let db: TestDatabase

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  await seedBrand(db, A, 'brand-a')
})
afterAll(async () => {
  await db?.drop()
})

const code = async (run: () => Promise<unknown>): Promise<string | null> =>
  run().then(
    () => null,
    (e: { code?: string }) => e.code ?? 'no_code',
  )

async function estimate(state = 'approved'): Promise<string> {
  const row = await db.admin.query(
    `insert into app.estimate (brand_id, method, tool, title, detail, amount_inr_micros, state, decided_at)
     values ($1, 'canva', 'platform', 'A picture', 'One picture', 10000000, $2, now()) returning id`,
    [A, state],
  )
  return row.rows[0].id as string
}

describe('a made picture', () => {
  it('is charged to the picture maker once per estimate: a second charge for the same estimate is refused', async () => {
    const id = await estimate()
    const charge = () =>
      db.admin.query(
        `insert into app.spend_entry (brand_id, kind, source, amount_inr_micros, estimate_id)
         values ($1, 'ai', 'platform', 10000000, $2)`,
        [A, id],
      )
    expect(await code(charge)).toBeNull()
    expect(await code(charge)).toBe('23505')
    // Entries that name no estimate (ads, older AI runs) are not limited.
    for (let i = 0; i < 2; i += 1)
      await db.admin.query(
        `insert into app.spend_entry (brand_id, kind, source, amount_inr_micros) values ($1, 'ads', 'meta', 1)`,
        [A],
      )
  })

  it('is made only with the post it made and when', async () => {
    const id = await estimate()
    expect(
      await code(() => db.admin.query(`update app.estimate set state = 'made' where id = $1`, [id])),
    ).toBe('23514')
    expect(
      await code(() =>
        db.admin.query(`update app.estimate set make_error = $2 where id = $1`, [id, 'x'.repeat(301)]),
      ),
    ).toBe('23514')
  })

  it('refuses a tool or a source outside the lists', async () => {
    expect(
      await code(() =>
        db.admin.query(
          `insert into app.spend_entry (brand_id, kind, source, amount_inr_micros) values ($1, 'ai', 'paint', 1)`,
          [A],
        ),
      ),
    ).toBe('23514')
    expect(
      await code(() =>
        db.admin.query(
          `insert into app.estimate (brand_id, method, tool, title, detail, amount_inr_micros)
           values ($1, 'canva', 'paint', 'A picture', 'One picture', 1)`,
          [A],
        ),
      ),
    ).toBe('23514')
  })
})

describe('down migration', () => {
  it('removes the new columns and the index', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 52)
      const cols = await own.admin.query(
        `select table_name, column_name from information_schema.columns
          where table_schema = 'app' and ((table_name = 'estimate' and column_name in
            ('content_item_id', 'content_version_id', 'made_at', 'make_error'))
            or (table_name = 'spend_entry' and column_name = 'estimate_id'))`,
      )
      expect(cols.rowCount).toBe(0)
      const index = await own.admin.query(`select to_regclass('app.spend_entry_one_per_estimate') as i`)
      expect(index.rows[0].i).toBeNull()
    } finally {
      await own.drop()
    }
  })
})
