import { createTestDatabase, type TestDatabase } from '@mkt/db/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  CAMPAIGN_PRICE,
  CREDIT_PRICE,
  GST_RATE,
  SERVICES,
} from '../../dashboard/src/screens/site/site-data.ts'
import * as topUp from '../../dashboard/src/screens/top-up-words.ts'
import { PHOTO_PRICE_INR } from '../src/estimates/prices.ts'

// The public home page states prices as fact, so they are held equal to what checkout charges.
let db: TestDatabase
beforeAll(async () => {
  db = await createTestDatabase()
}, 120_000)
afterAll(async () => db?.drop())

describe('the prices on the public home page', () => {
  it('counts pictures on the top up screen at the price one is sold for', () => {
    expect(topUp.PHOTO_PRICE_INR).toBe(PHOTO_PRICE_INR)
  })

  it('are the ones checkout charges', async () => {
    const { rows } = await db.admin.query<{ key: string; price: string }>(
      'select key, price_inr_micros::text as price from app.service',
    )
    const rupees = Object.fromEntries(rows.map((r) => [r.key, Number(r.price) / 1_000_000]))
    for (const s of SERVICES) expect([s.key, rupees[s.key.toLowerCase()]]).toEqual([s.key, s.price])
    for (const platform of ['meta', 'google', 'linkedin', 'x']) expect(rupees[platform]).toBe(CAMPAIGN_PRICE)
    expect(rupees['content']).toBe(CREDIT_PRICE)
    const gst = await db.admin.query<{ value: string }>(
      `select value from app.platform_setting where key = 'gst_percent'`,
    )
    expect(Number(gst.rows[0]?.value) / 100).toBe(GST_RATE)
  })
})
