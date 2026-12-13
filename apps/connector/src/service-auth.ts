import { timingSafeEqual } from 'node:crypto'
import { SIGNATURE_WINDOW_SECONDS, signRequest, signedHeaders } from '@mkt/shared'
import type { Request, RequestHandler } from 'express'

export { SIGNATURE_WINDOW_SECONDS, signRequest, signedHeaders }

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
