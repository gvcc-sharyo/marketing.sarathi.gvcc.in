import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// Envelope encryption of platform tokens (plan O9): a data key per brand encrypts each token set (AES-256-GCM, a
// fresh 96-bit nonce each time, the brand and connection bound in as associated data), and the master key from a
// file on the host wraps each data key. A copy of the database alone holds no readable token.

export interface Sealed {
  // The encrypted bytes followed by the 16-byte authentication tag.
  ciphertext: Buffer
  nonce: Buffer
}

const TAG = 16

function seal(key: Buffer, plaintext: Buffer, aad: string): Sealed {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(aad))
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()])
  return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]), nonce }
}

function open(key: Buffer, sealed: Sealed, aad: string): Buffer {
  if (sealed.ciphertext.length < TAG) throw new Error('not decryptable')
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.nonce)
  decipher.setAAD(Buffer.from(aad))
  decipher.setAuthTag(sealed.ciphertext.subarray(sealed.ciphertext.length - TAG))
  try {
    return Buffer.concat([
      decipher.update(sealed.ciphertext.subarray(0, sealed.ciphertext.length - TAG)),
      decipher.final(),
    ])
  } catch {
    // The reason (a wrong key, a changed byte, another brand) is never said: it would help no one but an attacker.
    throw new Error('not decryptable')
  }
}

export const newDataKey = (): Buffer => randomBytes(32)

// The wrapped key is the nonce, then the encrypted key and its tag, in one value.
export function wrapDataKey(master: Buffer, dataKey: Buffer): Buffer {
  const sealed = seal(master, dataKey, 'data-key')
  return Buffer.concat([sealed.nonce, sealed.ciphertext])
}

export function unwrapDataKey(master: Buffer, wrapped: Buffer): Buffer {
  return open(master, { nonce: wrapped.subarray(0, 12), ciphertext: wrapped.subarray(12) }, 'data-key')
}

// `aad` is `<brandId>:<connectionId>`: a token set moved to another brand or connection no longer decrypts.
export const encryptToken = (dataKey: Buffer, plaintext: string, aad: string): Sealed =>
  seal(dataKey, Buffer.from(plaintext, 'utf8'), aad)

export const decryptToken = (dataKey: Buffer, sealed: Sealed, aad: string): string =>
  open(dataKey, sealed, aad).toString('utf8')

// The same key, wrapped by another master key (a master key change; the tokens themselves stay as they are).
export const rewrapDataKey = (oldMaster: Buffer, newMaster: Buffer, wrapped: Buffer): Buffer =>
  wrapDataKey(newMaster, unwrapDataKey(oldMaster, wrapped))
