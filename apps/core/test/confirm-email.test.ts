import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { confirmToken } from '../src/auth/confirm-email.ts'
import { StandInProvider } from '../src/payments/provider.ts'
import { ThrowingMailer, type MemoryMailer } from '../src/testing.ts'
import { api } from './reads-support.ts'
import { createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

const password = 'a-long-enough-password'
const signUpAs = (email: string) => ({
  businessName: `Business of ${email}`,
  siteUrl: 'greenleaf.example',
  name: 'Meera Rao',
  email,
  password,
})
const order = {
  selection: { services: ['seo'], platforms: [], content: 'own', aiTools: [] },
  acceptedTerms: true,
  billing: { stateCode: '27' },
}

const mailTo = (stack: Stack, email: string) =>
  (stack.mailer as MemoryMailer).sent.filter((m) => m.to === email)
const linkToken = (text: string): string => /\/confirm-email\?token=(\S+)/.exec(text)![1]!
const verified = async (stack: Stack, email: string): Promise<boolean> =>
  (await stack.db.admin.query('select "emailVerified" as v from auth."user" where email = $1', [email]))
    .rows[0].v

async function customer(stack: Stack, email: string): Promise<{ client: TestClient; brandId: string }> {
  const made = await stack.newClient().request('POST', '/api/v1/sign-up', { body: signUpAs(email) })
  expect(made.status).toBe(201)
  const { client } = await enrolledClient(stack, email, password)
  return { client, brandId: made.json.brandId as string }
}

describe('confirming the email address, switched on', () => {
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({ signUp: true, confirmEmail: true, payments: new StandInProvider() })
  })
  afterAll(async () => stack?.close())

  it('mails a link at sign-up, holds payment until it is opened, and lets it through after', async () => {
    const email = 'new@confirm.example'
    const { client, brandId } = await customer(stack, email)
    expect(await verified(stack, email)).toBe(false)
    const first = mailTo(stack, email).filter((m) => m.text.includes('/confirm-email?token='))
    expect(first).toHaveLength(1)

    const held = await client.request('POST', api(brandId, '/orders'), { body: order })
    expect(held.status).toBe(409)
    expect(held.json.error.code).toBe('email_unconfirmed')

    expect((await client.request('POST', '/api/v1/account/confirm-email/send', { body: {} })).status).toBe(
      204,
    )
    const again = mailTo(stack, email).filter((m) => m.text.includes('/confirm-email?token='))
    expect(again).toHaveLength(2)

    const opened = await stack
      .newClient()
      .request('POST', '/api/v1/confirm-email', { body: { token: linkToken(again[1]!.text) } })
    expect(opened.status).toBe(204)
    expect(await verified(stack, email)).toBe(true)
    expect((await client.request('POST', api(brandId, '/orders'), { body: order })).status).toBe(201)
  })

  it('refuses a link that was altered, is out of date, or was made for another address', async () => {
    const email = 'other@confirm.example'
    await customer(stack, email)
    const { rows } = await stack.db.admin.query('select id from auth."user" where email = $1', [email])
    const id = rows[0].id as string
    const good = linkToken(mailTo(stack, email)[0]!.text)
    const secret = 'test-secret-'.padEnd(48, 'x')
    for (const token of [
      `${good.slice(0, -2)}${good.endsWith('AA') ? 'BB' : 'AA'}`,
      confirmToken(secret, id, email, new Date(0)),
      confirmToken(secret, id, 'someone@else.example', new Date()),
      'x'.repeat(40),
    ]) {
      const res = await stack.newClient().request('POST', '/api/v1/confirm-email', { body: { token } })
      expect([token.slice(0, 8), res.status]).toEqual([token.slice(0, 8), 400])
    }
    expect(await verified(stack, email)).toBe(false)
  })
})

describe('confirming the email address while mail cannot be sent', () => {
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({
      signUp: true,
      confirmEmail: true,
      payments: new StandInProvider(),
      mailer: new ThrowingMailer(),
    })
  })
  afterAll(async () => stack?.close())

  it('still makes the account, and says so when the link cannot be sent again', async () => {
    const { client } = await customer(stack, 'nomail@confirm.example')
    const again = await client.request('POST', '/api/v1/account/confirm-email/send', { body: {} })
    expect(again.status).toBe(502)
    expect(again.json.error.code).toBe('mail_not_sent')
  })
})

describe('confirming the email address, switched off (the default)', () => {
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({ signUp: true, payments: new StandInProvider() })
  })
  afterAll(async () => stack?.close())

  it('sends no link and takes the order at once', async () => {
    const email = 'plain@confirm.example'
    const { client, brandId } = await customer(stack, email)
    expect(await verified(stack, email)).toBe(true)
    expect(mailTo(stack, email).filter((m) => m.text.includes('confirm-email'))).toEqual([])
    expect((await client.request('POST', api(brandId, '/orders'), { body: order })).status).toBe(201)
  })
})
