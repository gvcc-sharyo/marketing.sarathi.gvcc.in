import { describe, expect, it } from 'vitest'
import { gstinCheckDigit, checkBilling } from '../src/payments/gst.ts'
import { billingProblem } from '../../dashboard/src/screens/order/gst.ts'

// The last character of a GSTIN is a check digit over the other fourteen.
const REAL = ['29AAJCG5930D1ZK', '27AAPFU0939F1ZV']
const states = [{ code: '29', name: 'Karnataka' }]
const typed = (gstin: string) => ({
  stateCode: '29',
  gstin,
  legalName: 'Example Traders',
  address: '1 Example Road',
  sez: false,
})

describe('the GSTIN check digit', () => {
  it('matches real numbers', () => {
    for (const gstin of REAL) expect(gstinCheckDigit(gstin)).toBe(gstin[14])
  })

  it('refuses a number with one character mistyped, on the server and on the screen alike', () => {
    for (const bad of ['29AAJCG5930D1ZA', '29AAJCG5830D1ZK', '29AAJCC5930D1ZK']) {
      expect(() => checkBilling(typed(bad))).toThrow(/does not look right/)
      expect(billingProblem(typed(bad), states)).toMatch(/does not look right/)
    }
    expect(checkBilling(typed('29AAJCG5930D1ZK')).gstin).toBe('29AAJCG5930D1ZK')
    expect(billingProblem(typed('29AAJCG5930D1ZK'), states)).toBeNull()
  })
})
