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

async function asApp<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: db.urlFor('app') })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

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

const newReport = (c: pg.Client, brand: string, state = 'queued') =>
  c
    .query(
      `insert into app.site_report (brand_id, state, site_url, business_name) values ($1, $2, 'https://example.com', 'Example') returning id`,
      [brand, state],
    )
    .then((r) => r.rows[0].id as string)

describe('prospect brands', () => {
  it('create_prospect makes a prospect brand with its approval setting', async () => {
    const id = await asApp(
      async (c) => (await c.query("select app.create_prospect('Pros', 'pros-co') as id")).rows[0].id,
    )
    const row = await db.admin.query('select kind, status from app.brand where id = $1', [id])
    expect(row.rows).toEqual([{ kind: 'prospect', status: 'onboarding' }])
    const setting = await db.admin.query('select 1 from app.approval_setting where brand_id = $1', [id])
    expect(setting.rowCount).toBe(1)
  })

  it('a brand made with create_brand stays a customer', async () => {
    const id = await asApp(
      async (c) => (await c.query("select app.create_brand('Cust', 'cust-co') as id")).rows[0].id,
    )
    const row = await db.admin.query('select kind from app.brand where id = $1', [id])
    expect(row.rows[0].kind).toBe('customer')
  })

  it('close_prospect closes a prospect and refuses a customer brand', async () => {
    const pid = await asApp(
      async (c) => (await c.query("select app.create_prospect('P2', 'pros-two') as id")).rows[0].id,
    )
    await asApp((c) => c.query('select app.close_prospect($1)', [pid]))
    expect((await db.admin.query('select status from app.brand where id = $1', [pid])).rows[0].status).toBe(
      'closed',
    )
    expect(await code(() => asApp((c) => c.query('select app.close_prospect($1)', [A])))).not.toBeNull()
    expect((await db.admin.query('select status from app.brand where id = $1', [A])).rows[0].status).not.toBe(
      'closed',
    )
  })

  it('the weekly planner list never includes a prospect, even with auto_plan on', async () => {
    const pid = await asApp(
      async (c) => (await c.query("select app.create_prospect('P3', 'pros-three') as id")).rows[0].id,
    )
    await db.admin.query('update app.brand set auto_plan = true where id = any($1::uuid[])', [[pid, A]])
    const ids = (await asApp((c) => c.query('select app.brands_with_auto_plan() as id'))).rows.map(
      (r) => r.id,
    )
    expect(ids).toContain(A)
    expect(ids).not.toContain(pid)
  })

  it('the owner brand list leaves prospects out and the prospect list has only them', async () => {
    const user = await db.admin.query('select user_id from app.membership limit 1')
    const owner = user.rows[0].user_id as string
    await db.admin.query('insert into app.platform_owner (user_id) values ($1) on conflict do nothing', [
      owner,
    ])
    const brands = await asApp((c) => c.query('select slug from app.brands_for_platform_owner($1)', [owner]))
    const slugs = brands.rows.map((r) => r.slug)
    expect(slugs).toContain('brand-a')
    expect(slugs).not.toContain('pros-co')
    const prospects = await asApp((c) =>
      c.query('select slug from app.prospects_for_platform_owner($1)', [owner]),
    )
    expect(prospects.rows.map((r) => r.slug)).toContain('pros-co')
    expect(prospects.rows.map((r) => r.slug)).not.toContain('brand-a')
    const stranger = await asApp((c) =>
      c.query('select slug from app.prospects_for_platform_owner($1)', [
        '44444444-4444-4444-8444-444444444444',
      ]),
    )
    expect(stranger.rowCount).toBe(0)
  })
})

describe('site_report', () => {
  it('is invisible to another brand and cannot be written for one', async () => {
    await inTx(A, async (c) => {
      await newReport(c, A)
      await c.query('savepoint w')
      expect(await code(() => newReport(c, B))).toBe('42501')
      await c.query('rollback to savepoint w')
    })
    await inTx(B, async (c) => {
      expect((await c.query('select 1 from app.site_report')).rowCount).toBe(0)
    })
  })

  it('never lets the app role delete a report', async () => {
    await inTx(A, async (c) => {
      await newReport(c, A)
      expect(await code(() => c.query('delete from app.site_report'))).toBe('42501')
    })
  })

  it('refuses an unknown state and an out of range score', async () => {
    await inTx(A, async (c) => {
      await c.query('savepoint s')
      expect(await code(() => newReport(c, A, 'done'))).toBe('23514')
      await c.query('rollback to savepoint s')
      const id = await newReport(c, A)
      expect(await code(() => c.query('update app.site_report set score = 101 where id = $1', [id]))).toBe(
        '23514',
      )
    })
  })

  it('lets a queued report move on and refuses any change to a ready one', async () => {
    await inTx(A, async (c) => {
      const id = await newReport(c, A, 'running')
      await c.query(
        `update app.site_report set state = 'ready', score = 62, finished_at = now() where id = $1`,
        [id],
      )
      expect(await code(() => c.query('update app.site_report set score = 10 where id = $1', [id]))).toBe(
        '55000',
      )
    })
  })

  it('does not let the app role change the site or the brand of a report', async () => {
    await inTx(A, async (c) => {
      const id = await newReport(c, A)
      expect(
        await code(() =>
          c.query(`update app.site_report set site_url = 'https://x.test' where id = $1`, [id]),
        ),
      ).toBe('42501')
    })
  })

  it('has the second engines as an empty list on a new report, written by the app until the report is ready (0056)', async () => {
    await inTx(A, async (c) => {
      const id = await newReport(c, A, 'running')
      const fresh = await c.query('select engines from app.site_report where id = $1', [id])
      expect(fresh.rows[0].engines).toEqual([])
      const engines = [
        { engine: 'gemini', model: 'gemini-3.5-flash-lite', status: 'ok', note: null, probes: [] },
      ]
      await c.query(
        `update app.site_report set state = 'ready', engines = $2::jsonb, finished_at = now() where id = $1`,
        [id, JSON.stringify(engines)],
      )
      expect(
        (await c.query('select engines from app.site_report where id = $1', [id])).rows[0].engines,
      ).toEqual(engines)
      expect(
        await code(() => c.query(`update app.site_report set engines = '[]'::jsonb where id = $1`, [id])),
      ).toBe('55000')
    })
  })

  it('takes the engines column off cleanly when rolled back to 0055, keeping the reports', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 55)
      const col = await own.admin.query(
        `select 1 from information_schema.columns where table_schema = 'app' and table_name = 'site_report' and column_name = 'engines'`,
      )
      expect(col.rowCount).toBe(0)
      expect((await own.admin.query(`select to_regclass('app.site_report') as t`)).rows[0].t).not.toBeNull()
    } finally {
      await own.drop()
    }
  })

  it('comes off cleanly: the table and the column are gone after rolling back to 0038', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 38)
      const left = await own.admin.query(`select to_regclass('app.site_report') as t`)
      expect(left.rows[0].t).toBeNull()
      const col = await own.admin.query(
        `select 1 from information_schema.columns where table_schema = 'app' and table_name = 'brand' and column_name = 'kind'`,
      )
      expect(col.rowCount).toBe(0)
    } finally {
      await own.drop()
    }
  })
})
