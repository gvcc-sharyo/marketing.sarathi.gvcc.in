import { createHash, createHmac } from 'node:crypto'

// How the core signs a call to the connection service (plan task 6): the signature covers the method, the path and
// query, the time and the hash of the body, so a call cannot be replayed later, changed or sent to another path.
// Shared so that the core (which signs) and the connection service (which checks) cannot drift apart.
export const SIGNATURE_WINDOW_SECONDS = 60

export function signRequest(
  secret: string,
  method: string,
  path: string,
  body: Buffer | string,
  ts: number,
): string {
  const bodyHash = createHash('sha256').update(body).digest('hex')
  return createHmac('sha256', secret)
    .update(`${method.toUpperCase()}\n${path}\n${ts}\n${bodyHash}`)
    .digest('hex')
}

export function signedHeaders(
  secret: string,
  method: string,
  path: string,
  body: Buffer | string,
  now: Date,
): Record<string, string> {
  const ts = Math.floor(now.getTime() / 1000)
  return { 'x-ts': String(ts), 'x-sig': signRequest(secret, method, path, body, ts) }
}
