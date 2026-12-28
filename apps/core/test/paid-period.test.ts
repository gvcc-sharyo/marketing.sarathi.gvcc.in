import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addBrand, createStack, type Stack } from './support.ts'

let stack: Stack
const brands: Record<string, string> = {}

// `days` from today in India: negative is a month that has ended; null is a service nobody has to pay for.
async function business(name: string, services: Array<[string, number | null]>): Promise<void> {
  const id = await addBrand(stack, name)
  brands[id] = name
  await stack.db.admin.query('update app.brand set auto_plan = true where id = $1', [id])
  for (const [key, days] of services)
    await stack.db.admin.query(
      `insert into app.brand_service (brand_id, service_key, state, period_end)
       values ($1, $2, 'working', (now() at time zone 'Asia/Kolkata')::date + $3::int)`,
      [id, key, days],
    )
}

beforeAll(async () => {
  stack = await createStack({})
  await business('lapsed', [
    ['seo', -1],
    ['aeo', -1],
  ])
  await business('last-day', [
    ['seo', 0],
    ['aeo', 0],
  ])
  await business('set-up-by-owner', [
    ['seo', null],
    ['aeo', null],
  ])
  await business('one-service-left', [
    ['seo', -5],
    ['meta', 10],
  ])
  await business('no-services', [])
}, 120_000)
afterAll(async () => stack?.close())

// Asked the way the running service asks, as its own database role.
const picked = async (fn: string): Promise<string[]> => {
  const { rows } = await stack.appPool.query<{ id: string }>(`select ${fn}() as id`)
  return rows.map((r) => brands[r.id]!).sort()
}

describe('scheduled work after the paid month', () => {
  it('stops the monthly website check and the AI answers for a month that has ended', async () => {
    expect(await picked('app.brands_with_monthly_check')).toEqual(['last-day', 'set-up-by-owner'])
    expect(await picked('app.brands_with_aeo')).toEqual(['last-day', 'set-up-by-owner'])
  })

  it('stops weekly planning and ideas only once every service has ended', async () => {
    expect(await picked('app.brands_with_auto_plan')).toEqual([
      'last-day',
      'no-services',
      'one-service-left',
      'set-up-by-owner',
    ])
  })
})
