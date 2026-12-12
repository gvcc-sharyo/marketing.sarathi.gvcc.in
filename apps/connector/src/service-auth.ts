import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Request, RequestHandler } from 'express'

// The core calls the connection service with a signed request (plan task 6): the signature covers the method, the
// path and query, the time and the hash of the body, so a request cannot be replayed later (60 seconds), changed or
// sent to another path. An unsigned, wrongly signed or stale request is 401 with no detail.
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

export function serviceAuth(secret: string, now: () => Date): RequestHandler {
  return (req, res, next) => {
    const ts = Number(req.header('x-ts'))
    const sig = req.header('x-sig') ?? ''
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    const fresh =
      Number.isInteger(ts) && Math.abs(Math.floor(now().getTime() / 1000) - ts) <= SIGNATURE_WINDOW_SECONDS
    const expected = Buffer.from(signRequest(secret, req.method, req.originalUrl, body, fresh ? ts : 0))
    const given = Buffer.from(sig)
    if (!fresh || expected.length !== given.length || !timingSafeEqual(expected, given)) {
      res.status(401).json({})
      return
    }
    next()
  }
}

// The body of a signed call, as JSON (the signature was checked on the raw bytes first).
export const bodyOf = (req: Request): unknown => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return {}
  try {
    return JSON.parse(req.body.toString('utf8'))
  } catch {
    return undefined
  }
}
