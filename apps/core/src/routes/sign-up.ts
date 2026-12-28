import type { Pool } from '@mkt/db'
import { withBrand } from '@mkt/db'
import { TERMS_VERSION } from '@mkt/shared'
import { z } from 'zod'
import type { RouteTable } from '../access/routes.ts'
import { attemptKey, type AttemptLimiter } from '../auth/limiter.ts'
import type { Auth } from '../auth/options.ts'
import { PASSWORD_MAX } from '../auth/policy.ts'
import { confirmEmail, emailConfirmed, sendConfirmation } from '../auth/confirm-email.ts'
import { addBusiness, signUp } from '../auth/sign-up.ts'
import { principalOf } from '../auth/session.ts'
import { visibleBrands } from './brands.ts'
import { AppError } from '../errors.ts'
import type { AuditSink, Mailer } from '../ports.ts'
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
    // Set where a sign-up has to confirm its email address by a link before paying.
    confirm: boolean
    mailer: Mailer
    secret: string
    origin: string
    now: () => Date
    onMailFailure?: (error: unknown) => void
  },
): void {
  const schema = body(deps.passwordMin)
  // A link that cannot be sent never fails the request: the payment page offers to send it again.
  const sendLink = async (userId: string): Promise<void> => {
    try {
      await sendConfirmation(deps, userId)
    } catch (error) {
      deps.onMailFailure?.(error)
    }
  }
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
        const made = await signUp(deps.auth, deps.pool, { ...input, emailVerified: !deps.confirm })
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
        if (deps.confirm) await sendLink(made.userId)
        res.status(201).json({ brandId: made.brandId })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/confirm-email',
    access: { kind: 'public' },
    summary: 'Confirm an email address with the link that was mailed to it',
    handlers: [
      validate({ body: z.strictObject({ token: z.string().min(20).max(300) }) }),
      async (req, res) => {
        const { body: input } = inputOf<{ body: { token: string } }>(res)
        const key = attemptKey('/confirm-email', req.ip ?? 'unknown')
        if (deps.limiter.check(key) > 0)
          throw new AppError(429, 'too_many_attempts', 'Too many attempts. Try again later.')
        if (!(await confirmEmail(deps.pool, deps.secret, input.token, deps.now()))) {
          deps.limiter.fail(key)
          throw new AppError(400, 'link_not_valid', 'This link is not valid or has expired.')
        }
        res.status(204).end()
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/account/confirm-email/send',
    access: { kind: 'enrolled' },
    summary: 'Mail the confirmation link again',
    handlers: [
      async (_req, res) => {
        const { userId } = principalOf(res)
        if (deps.confirm && !(await emailConfirmed(deps.pool, userId))) {
          const key = attemptKey('/account/confirm-email/send', userId)
          if (deps.limiter.check(key) > 0)
            throw new AppError(429, 'too_many_attempts', 'Too many attempts. Try again later.')
          // Asked for by name, so a link that did not go is said, not passed over.
          try {
            await sendConfirmation(deps, userId)
          } catch (error) {
            deps.onMailFailure?.(error)
            throw new AppError(
              502,
              'mail_not_sent',
              'The link could not be sent. Try again in a few minutes.',
            )
          }
          deps.limiter.fail(key)
        }
        res.status(204).end()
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
