import { describe, expect, it } from 'vitest'
import { billingProblem, emptyBilling } from '../src/screens/order/gst'

const states = [{ code: '29', name: 'Karnataka' }]

// The pay screen says the same as the core, before anything is sent.
describe('the invoice details on the pay screen', () => {
  const typed = { ...emptyBilling(), stateCode: '29', gstin: '29ABCDE1234F1Z5' }

  it('asks for the registered name and address with a GSTIN', () => {
    expect(billingProblem(typed, states)).toMatch(/name and billing address/)
    expect(billingProblem({ ...typed, legalName: 'Example Traders' }, states)).toMatch(
      /name and billing address/,
    )
    expect(
      billingProblem({ ...typed, legalName: 'Example Traders', address: '1 Test Road' }, states),
    ).toBeNull()
  })

  it('asks for neither without a GSTIN', () => {
    expect(billingProblem({ ...typed, gstin: '' }, states)).toBeNull()
  })
})
