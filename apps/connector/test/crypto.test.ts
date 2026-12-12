import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  decryptToken,
  encryptToken,
  newDataKey,
  rewrapDataKey,
  unwrapDataKey,
  wrapDataKey,
} from '../src/crypto.ts'

describe('envelope encryption', () => {
  const dataKey = newDataKey()
  const aad = 'brand-1:connection-1'

  it('round-trips a token and never repeats a nonce', () => {
    const a = encryptToken(dataKey, 'secret-token-value', aad)
    const b = encryptToken(dataKey, 'secret-token-value', aad)
    expect(decryptToken(dataKey, a, aad)).toBe('secret-token-value')
    expect(a.nonce.equals(b.nonce)).toBe(false)
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false)
    expect(a.ciphertext.toString('utf8')).not.toContain('secret-token-value')
  })

  it('fails for another brand or connection, a flipped byte, or another key', () => {
    const sealed = encryptToken(dataKey, 'secret-token-value', aad)
    expect(() => decryptToken(dataKey, sealed, 'brand-2:connection-1')).toThrow('not decryptable')
    expect(() => decryptToken(dataKey, sealed, 'brand-1:connection-2')).toThrow('not decryptable')
    const flipped = Buffer.from(sealed.ciphertext)
    flipped[0] = flipped[0]! ^ 1
    expect(() => decryptToken(dataKey, { ...sealed, ciphertext: flipped }, aad)).toThrow('not decryptable')
    expect(() => decryptToken(newDataKey(), sealed, aad)).toThrow('not decryptable')
    expect(() => decryptToken(dataKey, { ...sealed, ciphertext: Buffer.alloc(3) }, aad)).toThrow(
      'not decryptable',
    )
  })

  it('wraps a data key under the master key, and a rewrap reads under the new master only', () => {
    const oldMaster = randomBytes(32)
    const newMaster = randomBytes(32)
    const wrapped = wrapDataKey(oldMaster, dataKey)
    expect(wrapped.includes(dataKey)).toBe(false)
    expect(unwrapDataKey(oldMaster, wrapped).equals(dataKey)).toBe(true)
    const again = rewrapDataKey(oldMaster, newMaster, wrapped)
    expect(unwrapDataKey(newMaster, again).equals(dataKey)).toBe(true)
    expect(() => unwrapDataKey(oldMaster, again)).toThrow('not decryptable')
  })
})
