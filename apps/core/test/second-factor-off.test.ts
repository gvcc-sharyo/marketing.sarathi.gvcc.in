import { describe, expect, it, vi } from 'vitest'
import { verifySecondFactorCode } from '../src/access/step-up.ts'
import { needsSecondFactor } from '../src/auth/session.ts'

describe('the second factor switch for staging', () => {
  it('is required for an owner and an admin, as before', () => {
    expect(needsSecondFactor(true, [])).toBe(true)
    expect(needsSecondFactor(false, [{ role: 'brand_admin' }])).toBe(true)
    expect(needsSecondFactor(false, [{ role: 'viewer' }])).toBe(false)
  })
  it('is not required for anyone when the deployment turns it off', () => {
    expect(needsSecondFactor(true, [], true)).toBe(false)
    expect(needsSecondFactor(false, [{ role: 'brand_admin' }], true)).toBe(false)
  })
  it('asks for the code of a sensitive action by default, and skips the check when off', async () => {
    const verifyTOTP = vi.fn(async () => ({}))
    const on = { api: { verifyTOTP } } as never
    const off = { api: { verifyTOTP }, secondFactorOff: true } as never
    const req = { headers: {} } as never
    await verifySecondFactorCode(on, req, '123456')
    expect(verifyTOTP).toHaveBeenCalledTimes(1)
    await verifySecondFactorCode(off, req, '000000')
    expect(verifyTOTP).toHaveBeenCalledTimes(1)
  })
})
