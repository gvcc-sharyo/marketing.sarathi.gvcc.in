import { describe, expect, it } from 'vitest'
import { billingBody, billingProblem, emptyBilling, splitTax } from '../src/screens/order/gst'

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

describe('a SEZ unit on the pay screen', () => {
  const zone = {
    stateCode: '29',
    gstin: '29ABCDE1234F1Z5',
    legalName: 'Example Zone Unit',
    address: '1 Zone Road',
    sez: true,
  }

  it('asks for the GSTIN', () => {
    expect(billingProblem({ ...zone, gstin: '' }, states)).toMatch(/SEZ.*GSTIN/)
    expect(billingProblem(zone, states)).toBeNull()
  })

  it('tells the server only when ticked', () => {
    expect(billingBody(zone).sez).toBe(true)
    expect(billingBody({ ...zone, sez: false })).not.toHaveProperty('sez')
  })

  it('shows IGST even in the seller’s state', () => {
    expect(splitTax(1_800_000_000n, '29', '29', true).kind).toBe('igst')
  })
})
