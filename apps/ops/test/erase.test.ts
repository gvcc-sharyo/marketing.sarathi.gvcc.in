import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, seedDefinition, type TestDatabase } from '@mkt/db/testing'
import { fixInvoiceTax } from '../../core/src/payments/orders.ts'
import { ERASE_TABLES, KEPT_TABLES, NOT_ERASED, Refused, eraseBrand } from '../src/erase.ts'

const OWNER = 'owner@erase.test'
const gone = randomUUID()
const stays = randomUUID()
const DAY = 24 * 3600 * 1000
const seller = { legalName: 'Example Company', addressLines: ['1 Example Road'] }

let db: TestDatabase
let adminUrl: string
const scalar = async (sql: string, args: unknown[] = []): Promise<number> =>
  (await db.admin.query<{ n: number }>(`select count(*)::int as n from ${sql}`, args)).rows[0]!.n

// Rows of one business in every table the tool looks at.
async function held(brandId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const table of ERASE_TABLES) {
    const column = table.startsWith('app.evaluation') ? 'subject_brand_id' : 'brand_id'
    if (table === 'app.evaluation_result') continue
    const n = await scalar(`${table} where ${column} = $1`, [brandId])
    if (n > 0) out[table] = n
  }
  return out
}

async function userId(email: string): Promise<string> {
  const made = await db.admin.query<{ id: string }>(
    `insert into auth."user" (name, email, "emailVerified") values ('n', $1, true) returning id`,
    [email],
  )
  return made.rows[0]!.id
}
const join = (brandId: string, user: string, role = 'brand_admin') =>
  db.admin.query('insert into app.membership (brand_id, user_id, role) values ($1, $2, $3)', [
    brandId,
    user,
    role,
  ])

async function order(brandId: string, by: string, state: 'created' | 'paid'): Promise<string> {
  const made = await db.admin.query<{ id: string }>(
    `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
        total_inr_micros, provider, provider_order_id, created_by, paid_at, invoice_no)
     values ($1, $2::text, '{}', 100, 18, 18, 118, 'stand_in', $3, $4,
        case when $2 = 'paid' then now() end, case when $2 = 'paid' then $3 end) returning id`,
    [brandId, state, `o_${randomUUID()}`, by],
  )
  const id = made.rows[0]!.id
  await db.admin.query(
    `insert into app.checkout_order_line (brand_id, order_id, service_key, label, amount_inr_micros)
     values ($1, $2, 'seo', 'SEO', 100)`,
    [brandId, id],
  )
  if (state === 'paid')
    await db.admin.query(
      `insert into app.payment (brand_id, order_id, provider_payment_id, amount_inr_micros) values ($1, $2, $3, 118)`,
      [brandId, id, `p_${randomUUID()}`],
    )
  return id
}

let only: string
let shared: string
let left: string
let namedOrder: string
let plainOrder: string
let definition: string

// A run that is open, with or without a worker on it right now.
async function openRun(brandId: string, attempt: 'none' | 'active'): Promise<string> {
  const run = await db.admin.query<{ id: string }>(
    `insert into app.run (brand_id, agent, definition_version_id, state, started_by_kind)
     values ($1, 'test-agent', $2, 'running', 'system') returning id`,
    [brandId, definition],
  )
  const jobId = randomUUID()
  await db.admin.query(
    `insert into app.job_input (job_id, brand_id, run_id, class, input, expected_result_type)
     values ($1, $2, $3, 'interactive', '{}', 'summary')`,
    [jobId, brandId, run.rows[0]!.id],
  )
  if (attempt === 'active')
    await db.admin.query(
      `insert into app.job_attempt (brand_id, job_id, attempt_number, worker_id, token_id)
       values ($1, $2, 1, 'w', $3)`,
      [brandId, jobId, randomUUID()],
    )
  return jobId
}

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  // The tool runs as the database superuser in production (ADMIN_DATABASE_URL), so it is tested as one: row
  // security does not narrow its deletes, only its own conditions do.
  adminUrl = (db.admin as unknown as { options: { connectionString: string } }).options.connectionString
  await seedBrand(db, gone, 'gone')
  await seedBrand(db, stays, 'stays')
  const owner = await userId(OWNER)
  await db.admin.query('insert into app.platform_owner (user_id) values ($1)', [owner])
  only = await userId('only@erase.test')
  shared = await userId('shared@erase.test')
  await join(gone, only)
  await join(gone, shared)
  await join(stays, shared)
  plainOrder = await order(gone, only, 'paid')
  await order(gone, only, 'created')
  // billed under another name than the business's own
  namedOrder = await order(gone, only, 'paid')
  await db.admin.query(
    `update app.checkout_order set customer_legal_name = 'Gone Trading LLP', customer_state_code = '29' where id = $1`,
    [namedOrder],
  )
  await db.admin.query(`update app.checkout_order set customer_state_code = '29' where id = $1`, [plainOrder])
  // someone who was removed from this business earlier and belongs to no other
  left = await userId('left@erase.test')
  await db.admin.query(
    `select audit.append($1, 'user'::app.actor_kind, $2::uuid, 'users.removed', 'success', $3, '{}'::jsonb)`,
    [gone, only, left],
  )
  // a run waiting on an answer: open, but nobody is working on it
  definition = await seedDefinition(db)
  await openRun(gone, 'none')
  await order(stays, shared, 'paid')
  await db.admin.query(`update app.brand set site_url = 'https://gone.example' where id = $1`, [gone])
}, 120_000)
afterAll(async () => db?.drop())

const erase = (extra: Partial<Parameters<typeof eraseBrand>[0]> = {}) =>
  eraseBrand({ adminUrl, slug: 'gone', byEmail: OWNER, ...extra })

const close = async (brandId: string) => {
  await db.admin.query(`update app.brand set status = 'closed' where id = $1`, [brandId])
  await db.admin.query(
    `select audit.append($1, 'system'::app.actor_kind, null, 'brand.closed', 'success', $2, '{}'::jsonb)`,
    [brandId, brandId],
  )
}

describe('the list of what is erased', () => {
  it('names every table that holds a business, so a new one cannot be forgotten', async () => {
    const found = await db.admin.query<{ name: string }>(
      `select distinct n.nspname || '.' || c.relname as name
         from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and a.attname in ('brand_id', 'subject_brand_id') and not a.attisdropped
          and n.nspname not in ('audit', 'pg_catalog')`,
    )
    const listed = new Set([...ERASE_TABLES, ...KEPT_TABLES, ...NOT_ERASED])
    expect(found.rows.map((r) => r.name).filter((t) => !listed.has(t))).toEqual([])
  })
})

describe('the guards against deleting', () => {
  it('are only the two the tool deals with', async () => {
    const found = await db.admin.query<{ name: string }>(
      `select distinct t.tgname as name from pg_trigger t join pg_class c on c.oid = t.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
        where not t.tgisinternal and (t.tgtype & 8) <> 0 and n.nspname || '.' || c.relname = any($1)
        order by 1`,
      [ERASE_TABLES],
    )
    expect(found.rows.map((r) => r.name)).toEqual(['brand_photo_delete_guard', 'content_version_no_change'])
  })
})

describe('erasing a business', () => {
  it('refuses one that is not closed, someone who is not the owner, and a wrong name to confirm', async () => {
    await expect(erase({ confirm: 'gone' })).rejects.toThrow(/closed/)
    await close(gone)
    await expect(erase({ byEmail: 'only@erase.test', confirm: 'gone' })).rejects.toThrow(Refused)
    await expect(erase({ slug: 'nobody', confirm: 'nobody' })).rejects.toThrow(Refused)
    await expect(erase({ confirm: 'stays', onRequest: true })).rejects.toThrow(/--confirm gone/)
  })

  it('waits 30 days after closing unless the customer asked', async () => {
    await expect(erase({ confirm: 'gone' })).rejects.toThrow(/30 days/)
    const later = new Date(Date.now() + 29 * DAY)
    await expect(erase({ confirm: 'gone', now: later })).rejects.toThrow(/30 days/)
  })

  it('refuses while a worker is busy with it, but not because a run is only waiting', async () => {
    const jobId = await openRun(gone, 'active')
    await expect(erase({ confirm: 'gone', onRequest: true })).rejects.toThrow(/still running/)
    await db.admin.query(
      `update app.job_attempt set state = 'succeeded', ended_at = now() where job_id = $1`,
      [jobId],
    )
  })

  it('without --confirm only says what it would do', async () => {
    const before = await held(gone)
    const plan = await erase({ onRequest: true })
    expect(plan.erased).toBe(false)
    // people of this business only; someone who also belongs to another one keeps their account
    expect(plan.accounts).toContain('only@erase.test')
    expect(plan.accounts).toContain('left@erase.test')
    expect(plan.accounts).not.toContain('shared@erase.test')
    expect(plan.accounts).not.toContain(OWNER)
    expect(plan.rows['app.content_version']).toBe(1)
    expect(plan.kept['app.checkout_order']).toBe(2)
    expect(await held(gone)).toEqual(before)
  })

  it('removes that business only, keeps what tax law needs, and leaves a record', async () => {
    const other = await held(stays)
    expect(Object.keys(other).length).toBeGreaterThan(8)
    const done = await erase({ confirm: 'gone', now: new Date(Date.now() + 31 * DAY) })
    expect(done.erased).toBe(true)

    // the unpaid order goes; the paid one stays with its line and payment
    expect(await held(gone)).toEqual({})
    expect(await held(stays)).toEqual(other)
    for (const table of KEPT_TABLES) expect(await scalar(`${table} where brand_id = $1`, [gone])).toBe(2)
    expect(await scalar('auth."user" where id = $1', [left])).toBe(0)
    // the name each invoice carries is fixed before the business loses it, and stays when the invoice is made later
    const names = async () =>
      (
        await db.admin.query<{ id: string; invoice_name: string }>(
          `select id, invoice_name from app.checkout_order where brand_id = $1`,
          [gone],
        )
      ).rows.reduce<Record<string, string>>((all, r) => ({ ...all, [r.id]: r.invoice_name }), {})
    const fixed = { [plainOrder]: 'gone', [namedOrder]: 'Gone Trading LLP' }
    expect(await names()).toEqual(fixed)
    const pool = new pg.Pool({ connectionString: adminUrl, max: 1 })
    const connection = await pool.connect()
    try {
      await fixInvoiceTax(connection, gone, seller)
    } finally {
      connection.release()
      await pool.end()
    }
    expect(await names()).toEqual(fixed)

    const brand = await db.admin.query('select name, slug, site_url, status from app.brand where id = $1', [
      gone,
    ])
    expect(brand.rows[0].name).toBe('Erased business')
    expect(brand.rows[0].slug).toMatch(/^erased-[0-9a-f]{12}$/)
    expect(brand.rows[0].site_url).toBeNull()

    expect(await scalar('auth."user" where id = $1', [only])).toBe(0)
    expect(await scalar('auth."user" where id = $1', [shared])).toBe(1)
    expect(await scalar(`audit.log where brand_id = $1 and action = 'brand.erased'`, [gone])).toBe(1)

    // the guard on approved content is back
    const client = new pg.Client({ connectionString: adminUrl })
    await client.connect()
    try {
      await expect(
        client.query('delete from app.content_version where brand_id = $1', [stays]),
      ).rejects.toThrow(/cannot be changed or removed/)
    } finally {
      await client.end()
    }
  })
})

describe('someone who joins another business while the erase runs', () => {
  it('keeps their account', async () => {
    const race = randomUUID()
    await seedBrand(db, race, 'race')
    const joiner = await userId('joiner@erase.test')
    await join(race, joiner)
    await db.admin.query(`update app.brand set status = 'closed' where id = $1`, [race])
    const other = new pg.Client({ connectionString: adminUrl })
    await other.connect()
    try {
      await other.query('begin')
      await other.query('insert into app.membership (brand_id, user_id, role) values ($1, $2, $3)', [
        stays,
        joiner,
        'viewer',
      ])
      const running = erase({ slug: 'race', confirm: 'race', onRequest: true })
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await other.query('commit')
      const done = await running
      expect(done.accounts).not.toContain('joiner@erase.test')
    } finally {
      await other.end()
    }
    const kept = await db.admin.query('select email from auth."user" where id = $1', [joiner])
    expect(kept.rows).toEqual([{ email: 'joiner@erase.test' }])
  })
})
