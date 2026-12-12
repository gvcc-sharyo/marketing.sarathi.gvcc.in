import { createHmac, timingSafeEqual } from 'node:crypto'

// The public address of a stored post picture (plan O12, Task 5): Instagram fetches the image from an https address when
// the post is made. The address is an unguessable token that names the brand, the picture and the moment it stops
// working. The connection service makes it; the core serves it. Both derive the signing key from the service token.
export const MEDIA_ADDRESS_MINUTES = 15

export const mediaSecretOf = (serviceSecret: string): string =>
  createHmac('sha256', serviceSecret).update('media-address-key').digest('hex')

const sign = (secret: string, body: string): string =>
  createHmac('sha256', secret).update(`media-address:${body}`).digest('base64url')

export function mediaAddress(input: {
  brandId: string
  sha256: string
  expiresAt: Date
  secret: string
}): string {
  const body = `${input.brandId}.${input.sha256}.${input.expiresAt.getTime()}`
  return `${Buffer.from(body).toString('base64url')}.${sign(input.secret, body)}`
}

export function readMediaAddress(
  token: string,
  secret: string,
  now: Date,
): { brandId: string; sha256: string } | null {
  const [encoded, signature, ...rest] = token.split('.')
  if (encoded === undefined || signature === undefined || rest.length > 0) return null
  const body = Buffer.from(encoded, 'base64url').toString('utf8')
  const expected = Buffer.from(sign(secret, body))
  const given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  const [brandId, sha256, expires] = body.split('.')
  if (brandId === undefined || sha256 === undefined || expires === undefined) return null
  if (!/^[0-9a-f]{64}$/.test(sha256) || Number(expires) <= now.getTime()) return null
  return { brandId, sha256 }
}
