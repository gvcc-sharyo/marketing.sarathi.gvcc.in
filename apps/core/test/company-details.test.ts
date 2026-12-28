import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { companyReply } from '../../dashboard/src/api/schemas.ts'
import { createStack, type Stack } from './support.ts'

describe('who runs the service, when the deployment has not said', () => {
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({})
  })
  afterAll(async () => stack?.close())

  it('answers anyone with no name and no address', async () => {
    const open = await stack.newClient().request('GET', '/api/v1/company')
    expect(open.status).toBe(200)
    expect(companyReply.parse(open.json)).toEqual({ legalName: null, addressLines: [] })
  })
})

describe('who runs the service, from the seller settings', () => {
  const seller = { legalName: 'Example Company', addressLines: ['1 Example Road', 'Example Town 560000'] }
  let stack: Stack
  beforeAll(async () => {
    stack = await createStack({ seller })
  })
  afterAll(async () => stack?.close())

  it('gives someone with no session the name and address the invoices carry', async () => {
    const open = await stack.newClient().request('GET', '/api/v1/company')
    expect(open.status).toBe(200)
    expect(companyReply.parse(open.json)).toEqual(seller)
  })
})
