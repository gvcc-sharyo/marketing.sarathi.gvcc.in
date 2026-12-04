import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, type TestDatabase } from '../src/testing.ts'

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

const addPlan = async (c: pg.Client, brand: string, week = '2026-12-07'): Promise<string> =>
  (
    await c.query<{ id: string }>(
      "insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, $2, 'system') returning id",
      [brand, week],
    )
  ).rows[0]!.id

const addSlot = (c: pg.Client, brand: string, plan: string, state = 'planned', topic = 't') =>
  c.query(
    'insert into app.content_plan_slot (brand_id, plan_id, channel, day, theme, topic, state) values ($1, $2, $3, $4, $5, $6, $7)',
    [brand, plan, 'instagram', '2026-12-08', 'theme', topic, state],
  )

describe('content plan schema', () => {
  it('has the two tables and the brand switch, off by default', async () => {
    const t = await db.admin.query(
      "select tablename from pg_tables where schemaname = 'app' and tablename like 'content_plan%' order by 1",
    )
    expect(t.rows.map((r) => r.tablename)).toEqual(['content_plan', 'content_plan_slot'])
    const b = await db.admin.query('select auto_plan from app.brand where id = $1', [A])
    expect(b.rows[0].auto_plan).toBe(false)
  })

  it("refuses a state the check does not list, and defaults a slot's attempt to 0", async () => {
    await inTx(A, async (c) => {
      const plan = await addPlan(c, A)
      await c.query('savepoint s')
      expect(await code(() => addSlot(c, A, plan, 'garbage'))).toBe('23514')
      await c.query('rollback to savepoint s')
      for (const s of [
        'planned',
        'in_production',
        'awaiting_approval',
        'approved',
        'needs_decision',
        'stopped',
      ]) {
        expect(await code(() => addSlot(c, A, plan, s, `t-${s}`))).toBeNull()
      }
      const r = await c.query('select attempt from app.content_plan_slot limit 1')
      expect(r.rows[0].attempt).toBe(0)
    })
  })

  it('keeps one plan per brand and week, and one slot per plan, channel, day and topic', async () => {
    await inTx(A, async (c) => {
      const plan = await addPlan(c, A)
      await c.query('savepoint s')
      expect(await code(() => addPlan(c, A))).toBe('23505')
      await c.query('rollback to savepoint s')
      expect(await code(() => addPlan(c, A, '2026-12-14'))).toBeNull()
      expect(await code(() => addSlot(c, A, plan))).toBeNull()
      await c.query('savepoint s2')
      expect(await code(() => addSlot(c, A, plan))).toBe('23505')
      await c.query('rollback to savepoint s2')
    })
  })

  it('refuses a plan created by a kind that is not an actor kind', async () => {
    await inTx(A, async (c) => {
      expect(
        await code(() =>
          c.query(
            "insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, '2026-12-07', 'robot')",
            [A],
          ),
        ),
      ).toBe('22P02')
    })
  })

  it('hides the plans and slots of another brand, and refuses writing into one', async () => {
    const adminPlan = (
      await db.admin.query<{ id: string }>(
        "insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, '2026-12-07', 'system') returning id",
        [B],
      )
    ).rows[0]!.id
    await db.admin.query(
      "insert into app.content_plan_slot (brand_id, plan_id, channel, day, theme, topic, state) values ($1, $2, 'instagram', '2026-12-08', 'th', 'tp', 'planned')",
      [B, adminPlan],
    )
    await inTx(A, async (c) => {
      expect((await c.query('select count(*)::int as n from app.content_plan')).rows[0].n).toBe(0)
      expect((await c.query('select count(*)::int as n from app.content_plan_slot')).rows[0].n).toBe(0)
      await c.query('savepoint s')
      expect(await code(() => addPlan(c, B, '2026-12-14'))).toBe('42501')
      await c.query('rollback to savepoint s')
      expect(await code(() => addSlot(c, B, adminPlan, 'planned', 'other'))).toBe('42501')
    })
    await inTx(B, async (c) => {
      expect((await c.query('select count(*)::int as n from app.content_plan_slot')).rows[0].n).toBe(1)
    })
  })

  it('refuses a slot whose plan belongs to another brand', async () => {
    const planB = (
      await db.admin.query<{ id: string }>(
        "insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, '2026-12-21', 'system') returning id",
        [B],
      )
    ).rows[0]!.id
    await inTx(A, async (c) => {
      expect(await code(() => addSlot(c, A, planB))).toBe('23503')
    })
  })
})
