import { TERMS_VERSION } from '@mkt/shared'
import type { Pool } from '@mkt/db'
import { z } from 'zod'
import type { RouteTable } from '../access/routes.ts'
import { acceptInvite, acceptInviteSignedIn, lookupInvite } from '../auth/invites.ts'
import { attemptKey, type AttemptLimiter } from '../auth/limiter.ts'
import type { Auth } from '../auth/options.ts'
import { PASSWORD_MAX } from '../auth/policy.ts'
import { principalOf } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

const token = z.string().min(20).max(200)
const lookupBody = z.strictObject({ token })
const acceptBody = (passwordMin: number) =>
  z.strictObject({
    token,
    name: z.string().trim().min(1).max(100),
    password: z.string().min(passwordMin).max(PASSWORD_MAX),
  })

// Public: the person has no session yet. The origin check in the request guard still applies.
export function registerInviteRoutes(
  table: RouteTable,
  deps: {
    auth: Auth
    pool: Pool
    limiter: AttemptLimiter
    audit: AuditSink
    passwordMin: number
  },
): void {
  const acceptSchema = acceptBody(deps.passwordMin)
  table.add({
    method: 'post',
    path: '/invites/lookup',
    access: { kind: 'public' },
    summary: 'Show an invited person their email, role and brand',
    handlers: [
      validate({ body: lookupBody }),
      async (req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof lookupBody> }>(res)
        const key = attemptKey('/invites/accept', req.ip ?? 'unknown')
        if (deps.limiter.check(key) > 0) {
          await deps.audit.record({
            action: 'auth.locked_out',
            actor: null,
            outcome: 'failure',
            detail: { path: '/invites/lookup' },
          })
          throw new AppError(429, 'too_many_attempts', 'Too many attempts. Try again later.')
        }
        let found: Awaited<ReturnType<typeof lookupInvite>>
        try {
          found = await lookupInvite(deps.pool, body.token)
        } catch (error) {
          deps.limiter.fail(key)
          await deps.audit.record({ action: 'auth.invite_lookup', actor: null, outcome: 'failure' })
          throw error
        }
        res.json(found)
      },
    ],
  })
  table.add({
    method: 'post',
    path: '/invites/accept',
    access: { kind: 'public' },
    summary: 'Accept an invite: make the account and the membership',
    handlers: [
      validate({ body: acceptSchema }),
      async (req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof acceptSchema> }>(res)
        const key = attemptKey('/invites/accept', req.ip ?? 'unknown')
        if (deps.limiter.check(key) > 0) {
          await deps.audit.record({
            action: 'auth.locked_out',
            actor: null,
            outcome: 'failure',
            detail: { path: '/invites/accept' },
          })
          throw new AppError(429, 'too_many_attempts', 'Too many attempts. Try again later.')
        }
        let accepted: Awaited<ReturnType<typeof acceptInvite>>
        try {
          accepted = await acceptInvite(deps.auth, deps.pool, {
            ...body,
            // In the redeeming transaction: if the entry cannot be written, nothing is granted.
            inside: (client, made) =>
              deps.audit.record(
                {
                  action: 'auth.invite_accepted',
                  actor: made.userId,
                  brandId: made.brandId,
                  outcome: 'success',
                  detail: { termsVersion: TERMS_VERSION },
                },
                client,
              ),
          })
        } catch (error) {
          deps.limiter.fail(key)
          await deps.audit.record({ action: 'auth.invite_accepted', actor: null, outcome: 'failure' })
          throw error
        }
        deps.limiter.succeed(key)
        res.status(201).json({ userId: accepted.userId })
      },
    ],
  })
  table.add({
    method: 'post',
    path: '/invites/accept-signed-in',
    access: { kind: 'enrolled' },
    summary: 'Accept an invite for another business with the account you already have',
    handlers: [
      validate({ body: lookupBody }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof lookupBody> }>(res)
        const person = principalOf(res)
        const key = attemptKey('/invites/accept-signed-in', person.userId)
        if (deps.limiter.check(key) > 0)
          throw new AppError(429, 'too_many_attempts', 'Too many attempts. Try again later.')
        try {
          const accepted = await acceptInviteSignedIn(deps.pool, {
            token: body.token,
            userId: person.userId,
            email: person.email,
            inside: (client, made) =>
              deps.audit.record(
                {
                  action: 'auth.invite_accepted',
                  actor: made.userId,
                  brandId: made.brandId,
                  outcome: 'success',
                  detail: { termsVersion: TERMS_VERSION },
                },
                client,
              ),
          })
          deps.limiter.succeed(key)
          res.json(accepted)
        } catch (error) {
          deps.limiter.fail(key)
          throw error
        }
      },
    ],
  })
}
