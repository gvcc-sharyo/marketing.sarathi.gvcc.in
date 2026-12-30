import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { deliverPending } from '../src/notify/notifications.ts'
import { queuePeriodReminders } from '../src/notify/period-reminder.ts'
import { MemoryMailer } from '../src/testing.ts'
import { addBrand, addUser, createStack, type Stack } from './support.ts'

const password = 'correct horse battery staple'
let stack: Stack
const brands: Record<string, string> = {}

// `days` from today in India, per service.
async function business(name: string, services: Array<[string, number]>, status = 'active'): Promise<void> {
  const id = await addBrand(stack, name)
  brands[name] = id
  await stack.db.admin.query('update app.brand set status = $2 where id = $1', [id, status])
  await addUser(stack, { email: `admin@${name}.test`, password, role: 'brand_admin', brandId: id })
  await addUser(stack, { email: `viewer@${name}.test`, password, role: 'viewer', brandId: id })
  for (const [key, days] of services)
    await stack.db.admin.query(
      `insert into app.brand_service (brand_id, service_key, state, period_end)
       values ($1, $2, 'working', (now() at time zone 'Asia/Kolkata')::date + $3::int)`,
      [id, key, days],
    )
}

const reminded = async (): Promise<string[]> => {
  const { rows } = await stack.db.admin.query<{ email: string }>(
    `select u.email from app.notification n join auth."user" u on u.id = n.user_id
      where n.kind = 'period_ending' order by u.email`,
  )
  return rows.map((r) => r.email)
}

beforeAll(async () => {
  stack = await createStack({})
  await business('ending', [
    ['seo', 3],
    // AI credit lasts 12 months: it does not end with the month it was ordered in.
    ['content', 3],
    ['meta', 20],
  ])
  await business('later', [['seo', 4]])
  await business('lapsed', [['seo', -1]])
  await business('shut', [['seo', 2]], 'closed')
}, 120_000)
afterAll(async () => stack?.close())

describe('the reminder before a paid month ends', () => {
  it('reaches the business admin once, three days before, and nobody else', async () => {
    expect(await queuePeriodReminders(stack.appPool, new Date())).toBe(1)
    expect(await reminded()).toEqual(['admin@ending.test'])
    expect(await queuePeriodReminders(stack.appPool, new Date())).toBe(0)
  })

  it('names the services and the day, and says where to order again', async () => {
    const mailer = new MemoryMailer()
    await deliverPending(
      stack.appPool,
      {
        pool: stack.appPool,
        mailer,
        clock: { now: () => new Date() },
        audit: { record: async () => undefined },
        publicOrigin: 'https://app.example.test',
      },
      10,
    )
    const day = await stack.db.admin.query<{ d: string }>(
      `select to_char((now() at time zone 'Asia/Kolkata')::date + 3, 'FMDD FMMonth YYYY') as d`,
    )
    const [mail] = mailer.sent
    expect(mail?.to).toBe('admin@ending.test')
    expect(mail?.subject).toBe(`Your paid month ends on ${day.rows[0]!.d}`)
    expect(mail?.text).toContain('SEO')
    expect(mail?.text).not.toContain('Meta')
    expect(mail?.text).not.toContain('AI content')
    expect(mail?.text).toContain('Nothing is charged automatically.')
    expect(mail?.text).toContain(`https://app.example.test/b/${brands['ending']}/order`)
  })
})
