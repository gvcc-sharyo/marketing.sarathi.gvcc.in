import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, rollBackTo, type TestDatabase } from '../src/testing.ts'

// The GST invoice details on an order (0057): checked by the database as well as the core.
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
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

// An order of ₹10,000 with ₹1,800 tax, with the given invoice columns.
const order = (c: pg.Client, brand: string, extra: Record<string, unknown> = {}) => {
  const cols = Object.keys(extra)
  return c
    .query(
      `insert into app.checkout_order (brand_id, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by${cols.map((k) => `, ${k}`).join('')})
       values ($1, '{}', 10000000000, 18, 1800000000, 11800000000, 'stand_in', 'order_' || gen_random_uuid(), $2
               ${cols.map((_, i) => `, $${i + 3}`).join('')})
       returning id, sac, customer_state_code, cgst_inr_micros`,
      [brand, USER, ...Object.values(extra)],
    )
    .then((r) => r.rows[0])
}
const refused = (extra: Record<string, unknown>) => inTx(A, (c) => code(() => order(c, A, extra)))

describe('a supply to a Special Economic Zone on an order (0058)', () => {
  const zone = { customer_state_code: '29', customer_gstin: '29ABCDE1234F1Z5', customer_sez: true }
  const tax = { seller_gstin: '29AAAAA0000A1Z5' }

  it('is off unless said', async () => {
    await inTx(A, async (c) => {
      await order(c, A)
      const { rows } = await c.query('select customer_sez from app.checkout_order where brand_id = $1', [A])
      expect(rows[0].customer_sez).toBe(false)
    })
  })

  it('needs a GSTIN', async () => {
    expect(await refused({ customer_state_code: '29', customer_sez: true })).toBe('23514')
  })

  it('is taxed as IGST only, even in the seller’s state', async () => {
    const half = { cgst_inr_micros: 900000000, sgst_inr_micros: 900000000, igst_inr_micros: 0 }
    expect(await refused({ ...zone, ...tax, ...half })).toBe('23514')
    const whole = { cgst_inr_micros: 0, sgst_inr_micros: 0, igst_inr_micros: 1800000000 }
    expect(await refused({ ...zone, ...tax, ...whole })).toBeNull()
  })
})

describe('the invoice details on an order (0057)', () => {
  it('defaults the SAC to 998361 and leaves the state and the tax split unset, as on an older order', async () => {
    await inTx(A, async (c) => {
      const row = await order(c, A)
      expect(row.sac).toBe('998361')
      expect(row.customer_state_code).toBeNull()
      expect(row.cgst_inr_micros).toBeNull()
    })
  })

  it('keeps a state, a GSTIN of that state, a legal name, an address and a split that adds up', async () => {
    await inTx(A, async (c) => {
      const row = await order(c, A, {
        customer_state_code: '29',
        customer_gstin: '29ABCDE1234F1Z5',
        customer_legal_name: 'Example Traders',
        customer_address: '1 Test Road',
        seller_gstin: '29AAAAA0000A1Z5',
        cgst_inr_micros: 900000000,
        sgst_inr_micros: 900000000,
        igst_inr_micros: 0,
      })
      expect(row.cgst_inr_micros).toBe('900000000')
    })
    await inTx(A, async (c) =>
      expect(
        await code(() =>
          order(c, A, {
            customer_state_code: '27',
            cgst_inr_micros: 0,
            sgst_inr_micros: 0,
            igst_inr_micros: 1800000000,
          }),
        ),
      ).toBeNull(),
    )
  })

  it('refuses a GSTIN of another state, a malformed GSTIN or state, and a split that does not add up', async () => {
    expect(await refused({ customer_state_code: '27', customer_gstin: '29ABCDE1234F1Z5' })).toBe('23514')
    expect(await refused({ customer_gstin: '29ABCDE1234F1Z5' })).toBe('23514')
    expect(await refused({ customer_state_code: '27', customer_gstin: '27abcde1234f1z5' })).toBe('23514')
    expect(await refused({ customer_state_code: '2' })).toBe('23514')
    expect(await refused({ sac: '9983' })).toBe('23514')
    expect(await refused({ customer_legal_name: '' })).toBe('23514')
    expect(
      await refused({ cgst_inr_micros: 900000000, sgst_inr_micros: 899990000, igst_inr_micros: 0 }),
    ).toBe('23514')
    expect(await refused({ cgst_inr_micros: 900000000, sgst_inr_micros: 900000000 })).toBe('23514')
    expect(
      await refused({ cgst_inr_micros: 900000000, sgst_inr_micros: 0, igst_inr_micros: 900000000 }),
    ).toBe('23514')
  })

  it('keeps brand isolation: another brand reads nothing of it and cannot write it', async () => {
    await inTx(A, async (c) => {
      await order(c, A, { customer_state_code: '29' })
      await c.query("select set_config('app.brand_id', $1, true)", [B])
      const seen = await c.query(`select 1 from app.checkout_order where brand_id = $1`, [A])
      expect(seen.rowCount).toBe(0)
      expect(await code(() => order(c, A))).toBe('42501')
    })
  })

  it('comes off cleanly when rolled back to 0056, keeping the orders', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 56)
      const cols = await own.admin.query(
        `select column_name from information_schema.columns
          where table_schema = 'app' and table_name = 'checkout_order'
            and column_name in ('customer_state_code', 'customer_gstin', 'customer_legal_name', 'customer_address',
                                'seller_gstin', 'sac', 'cgst_inr_micros', 'sgst_inr_micros', 'igst_inr_micros')`,
      )
      expect(cols.rowCount).toBe(0)
      expect(
        (await own.admin.query(`select to_regclass('app.checkout_order') as t`)).rows[0].t,
      ).not.toBeNull()
    } finally {
      await own.drop()
    }
  })
})
