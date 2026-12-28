import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sessionReply, supportContactReply } from '../../dashboard/src/api/schemas.ts'
import { addUser, createStack, enrolledClient, type Stack } from './support.ts'

const PASSWORD = 'a-long-enough-password'

describe('the support contact, when none is set', () => {
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({})
  })
  afterAll(async () => stack?.close())

  it('answers anyone with nothing to show, and leaves it out of the session', async () => {
    const open = await stack.newClient().request('GET', '/api/v1/support-contact')
    expect(open.status).toBe(200)
    expect(open.json).toEqual({ email: null, whatsapp: null })
    await addUser(stack, { email: 'plain@example.test', password: PASSWORD, platformOwner: true })
    const { client } = await enrolledClient(stack, 'plain@example.test', PASSWORD)
    const session = await client.request('GET', '/api/v1/session')
    expect(session.status).toBe(200)
    expect(session.json).not.toHaveProperty('support')
  })
})

describe('the support contact, when the deployment sets it', () => {
  const support = { email: 'help@example.test', whatsapp: '+910000000000' }
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({ support })
  })
  afterAll(async () => stack?.close())

  it('is given to someone with no session, and to a signed-in person with their session', async () => {
    const open = await stack.newClient().request('GET', '/api/v1/support-contact')
    expect(open.status).toBe(200)
    expect(open.json).toEqual(support)
    await addUser(stack, { email: 'owner@example.test', password: PASSWORD, platformOwner: true })
    const { client } = await enrolledClient(stack, 'owner@example.test', PASSWORD)
    const session = await client.request('GET', '/api/v1/session')
    expect(session.json.support).toEqual(support)
    // The dashboard reads both replies as they are.
    expect(sessionReply.parse(session.json).support).toEqual(support)
    expect(supportContactReply.parse(open.json)).toEqual(support)
  })
})
