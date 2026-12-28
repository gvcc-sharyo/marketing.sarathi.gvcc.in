import type { Pool } from '@mkt/db'
import { withBrand } from '@mkt/db'
import { TERMS_VERSION } from '@mkt/shared'
import { z } from 'zod'
import type { RouteTable } from '../access/routes.ts'
import { attemptKey, type AttemptLimiter } from '../auth/limiter.ts'
import type { Auth } from '../auth/options.ts'
import { PASSWORD_MAX } from '../auth/policy.ts'
import { addBusiness, signUp } from '../auth/sign-up.ts'
import { principalOf } from '../auth/session.ts'
import { visibleBrands } from './brands.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

const body = (passwordMin: number) =>
  z.strictObject({
    businessName: z.string().trim().min(2).max(120),
    siteUrl: z.string().trim().min(3).max(300),
    name: z.string().trim().min(1).max(100),
    email: z.email().max(200),
    password: z.string().min(passwordMin).max(PASSWORD_MAX),
  })

// Public: the visitor has no session yet (the origin check in the request guard still applies). Closed unless the
// deployment opens it, so a production release never opens registration by itself. Every attempt counts against the
// caller's address, so one address cannot make accounts without end.
const addBody = z.strictObject({
  businessName: z.string().trim().min(2).max(120),
  siteUrl: z.string().trim().min(3).max(300),
})

// Most businesses one account may add; a guard against runaway use, not a plan limit.
const MAX_BUSINESSES = 10

export function registerSignUpRoutes(
  table: RouteTable,
  deps: {
    auth: Auth
    pool: Pool
    limiter: AttemptLimiter
    audit: AuditSink
    passwordMin: number
    open: boolean
  },
): void {
  const schema = body(deps.passwordMin)
  table.add({
    method: 'post',
    path: '/sign-up',
    access: { kind: 'public' },
    summary: 'A visitor makes their own account and self-serve business',
    handlers: [
      validate({ body: schema }),
      async (req, res) => {
        if (!deps.open)
          throw new AppError(403, 'sign_up_closed', 'Sign-up is not open yet. Ask for an invitation.')
        const { body: input } = inputOf<{ body: z.infer<typeof schema> }>(res)
        const key = attemptKey('/sign-up', req.ip ?? 'unknown')
        if (deps.limiter.check(key) > 0) {
          await deps.audit.record({
            action: 'auth.locked_out',
            actor: null,
            outcome: 'failure',
            detail: { path: '/sign-up' },
          })
          throw new AppError(429, 'too_many_attempts', 'Too many attempts. Try again later.')
        }
        deps.limiter.fail(key)
        const made = await signUp(deps.auth, deps.pool, input)
        await withBrand(deps.pool, made.brandId, (client) =>
          deps.audit.record(
            {
              action: 'auth.signed_up',
              actor: made.userId,
              brandId: made.brandId,
              subject: made.brandId,
              outcome: 'success',
              detail: { selfServe: true, termsVersion: TERMS_VERSION },
            },
            client,
          ),
        )
        res.status(201).json({ brandId: made.brandId })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/account/businesses',
    access: { kind: 'enrolled' },
    summary: 'A customer adds another business to their own account',
    handlers: [
      validate({ body: addBody }),
      async (_req, res) => {
        if (!deps.open)
          throw new AppError(
            403,
            'sign_up_closed',
            'Adding a business is not open yet. Ask for an invitation.',
          )
        const { body: input } = inputOf<{ body: z.infer<typeof addBody> }>(res)
        const principal = principalOf(res)
        // Only a customer: someone who runs a self-serve business of their own.
        const mine = (await visibleBrands(deps.pool, principal)).filter(
          (b) => b.selfServe && b.role === 'brand_admin',
        )
        if (mine.length === 0)
          throw new AppError(403, 'not_a_customer', 'Only a customer can add a business here.')
        if (mine.length >= MAX_BUSINESSES)
          throw new AppError(
            409,
            'too_many_businesses',
            'This account already has the most businesses it can hold. Contact GVCC to add more.',
          )
        const brandId = await addBusiness(deps.pool, principal.userId, input)
        await withBrand(deps.pool, brandId, (client) =>
          deps.audit.record(
            {
              action: 'brand.created',
              actor: principal.userId,
              brandId,
              subject: brandId,
              outcome: 'success',
              detail: { selfServe: true, addedByCustomer: true },
            },
            client,
          ),
        )
        res.status(201).json({ brandId })
      },
    ],
  })
}
