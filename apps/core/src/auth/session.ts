import type { Pool } from '@mkt/db'
import { fromNodeHeaders } from 'better-auth/node'
import type { RequestHandler, Response } from 'express'
import { AppError } from '../errors.ts'
import type { Auth } from './options.ts'

export type Role = 'brand_admin' | 'approver' | 'sales_contact' | 'viewer'

export interface Principal {
  userId: string
  sessionId: string
  // When this sign-in began (the session's creation, not its last renewal).
  sessionStartedAt: Date
  email: string
  name: string
  twoFactorEnabled: boolean
  isPlatformOwner: boolean
  memberships: { brandId: string; role: Role }[]
  needsSecondFactor: boolean
}

// SEC-1. Only a user whose every membership is Viewer is exempt. No memberships, or any other role,
// or being a platform owner, means a second factor is required.
// A staging deployment may turn it off for everyone (config SECOND_FACTOR_OFF, refused on any other address).
export function needsSecondFactor(
  isPlatformOwner: boolean,
  memberships: { role: Role }[],
  off = false,
): boolean {
  if (off) return false
  if (isPlatformOwner) return true
  if (memberships.length === 0) return true
  return memberships.some((membership) => membership.role !== 'viewer')
}

export function loadPrincipal(auth: Auth, pool: Pool, secondFactorOff = false): RequestHandler {
  return async (req, res, next) => {
    // Once the session is older than the refresh age the library extends it and sends a renewed cookie;
    // that cookie is passed on, or the browser's copy would still end 30 minutes after sign-in.
    // A screen's own check for news (a read marked x-background) does not count as the person being active,
    // or a tab left open would never reach the idle timeout.
    const background = req.method === 'GET' && req.headers['x-background'] !== undefined
    const { headers, response: session } = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
      returnHeaders: true,
      ...(background ? { query: { disableRefresh: true } } : {}),
    })
    for (const cookie of headers?.getSetCookie() ?? []) res.append('set-cookie', cookie)
    if (!session) throw new AppError(401, 'not_signed_in', 'Sign in to continue.')
    const userId = session.user.id
    // No brand is set yet, so these two named functions read across brands for this one user.
    const owner = await pool.query('select app.is_platform_owner($1) as owner', [userId])
    const rows = await pool.query('select brand_id, role from app.memberships_for_user($1)', [userId])
    const memberships = rows.rows.map((row) => ({ brandId: row.brand_id as string, role: row.role as Role }))
    const isPlatformOwner = Boolean(owner.rows[0]?.owner)
    const principal: Principal = {
      userId,
      sessionId: session.session.id,
      sessionStartedAt: new Date(session.session.createdAt),
      email: session.user.email,
      name: session.user.name,
      twoFactorEnabled: Boolean((session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled),
      isPlatformOwner,
      memberships,
      needsSecondFactor: needsSecondFactor(isPlatformOwner, memberships, secondFactorOff),
    }
    res.locals.principal = principal
    next()
  }
}

export function principalOf(res: Response): Principal {
  return res.locals.principal as Principal
}

// Until a second factor is set, only the enrolment routes (the library's, under /api/auth) work.
export const enrolmentGate: RequestHandler = (_req, res, next) => {
  const principal = principalOf(res)
  if (principal.needsSecondFactor && !principal.twoFactorEnabled) {
    throw new AppError(403, 'enrolment_required', 'Set up a second factor first.')
  }
  next()
}
