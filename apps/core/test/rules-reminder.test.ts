import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { queueRulesReminders } from '../src/notify/rules-reminder.ts'
import { deliverPending } from '../src/notify/notifications.ts'
import { MemoryMailer } from '../src/testing.ts'
import { addBrand, addUser, createStack, type Stack } from './support.ts'

const DAY = 86_400_000
const password = 'correct horse battery staple'
let stack: Stack
let first: string
let second: string
let closed: string

async function person(email: string, brandIds: string[], daysAgo: number): Promise<string> {
  const id = await addUser(stack, { email, password })
  for (const brandId of brandIds)
    await stack.db.admin.query('insert into app.membership (brand_id, user_id, role) values ($1, $2, $3)', [
      brandId,
      id,
      'viewer',
    ])
  await stack.db.admin.query(
    `update auth."user" set "createdAt" = now() - $2::int * interval '1 day' where id = $1`,
    [id, daysAgo],
  )
  return id
}

const reminded = async (): Promise<string[]> => {
  const { rows } = await stack.db.admin.query<{ email: string }>(
    `select u.email from app.notification n join auth."user" u on u.id = n.user_id
      where n.kind = 'rules_reminder' order by u.email`,
  )
  return rows.map((r) => r.email)
}

beforeAll(async () => {
  stack = await createStack({})
  first = await addBrand(stack, 'first')
  second = await addBrand(stack, 'second')
  closed = await addBrand(stack, 'shut')
  await stack.db.admin.query(`update app.brand set status = 'closed' where id = $1`, [closed])
  await person('long-standing@example.test', [first, second], 100)
  await person('new@example.test', [first], 10)
  await person('gone@example.test', [closed], 100)
  const owner = await person('owner@example.test', [first], 100)
  await stack.db.admin.query('insert into app.platform_owner (user_id) values ($1)', [owner])
}, 120_000)
afterAll(async () => stack?.close())

describe('the three-monthly reminder of the rules', () => {
  it('reaches each person of a business once, three months after joining', async () => {
    expect(await queueRulesReminders(stack.appPool, new Date())).toBe(1)
    expect(await reminded()).toEqual(['long-standing@example.test'])
    expect(await queueRulesReminders(stack.appPool, new Date())).toBe(0)
  })

  it('says what the rules are, what happens if they are broken, and where to read them', async () => {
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
    const [mail] = mailer.sent
    expect(mail?.to).toBe('long-standing@example.test')
    expect(mail?.text).toMatch(/every three months/)
    expect(mail?.text).toMatch(/suspend or end your account/)
    expect(mail?.text).toMatch(/punished under the law/)
    expect(mail?.text).toMatch(/report/)
    expect(mail?.text).toContain('https://app.example.test/terms')
    expect(mail?.text).toContain('https://app.example.test/privacy')
    expect(`${mail?.subject} ${mail?.text}`).not.toMatch(/Sarathi/)
  })

  it('comes round again before three months are up, and reaches those who have since been here that long', async () => {
    expect(await queueRulesReminders(stack.appPool, new Date(Date.now() + 71 * DAY))).toBe(1)
    expect(await queueRulesReminders(stack.appPool, new Date(Date.now() + 81 * DAY))).toBe(2)
    expect(await reminded()).toEqual([
      'long-standing@example.test',
      'long-standing@example.test',
      'new@example.test',
      'new@example.test',
    ])
  })
})
