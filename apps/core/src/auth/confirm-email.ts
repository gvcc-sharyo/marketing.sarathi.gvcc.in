import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Pool } from '@mkt/db'
import type { Mailer } from '../ports.ts'

// Confirming that a sign-up email address is real (ruling R254), only where the deployment asks for it. The link
// carries no record of its own: it is signed with the sign-in secret, names one account and its address, and stops
// working after two days. Opening it twice does no harm.
export const CONFIRM_HOURS = 48

const signature = (secret: string, userId: string, email: string, expires: number): string =>
  createHmac('sha256', secret).update(`confirm-email\n${userId}\n${email}\n${expires}`).digest('base64url')

export function confirmToken(secret: string, userId: string, email: string, now: Date): string {
  const expires = now.getTime() + CONFIRM_HOURS * 3_600_000
  return `${userId}.${expires}.${signature(secret, userId, email, expires)}`
}

export async function emailConfirmed(pool: Pool, userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ verified: boolean }>(
    'select "emailVerified" as verified from auth."user" where id = $1',
    [userId],
  )
  return rows[0]?.verified === true
}

export async function sendConfirmation(
  deps: { pool: Pool; mailer: Mailer; secret: string; origin: string; now: () => Date },
  userId: string,
): Promise<void> {
  const { rows } = await deps.pool.query<{ email: string }>('select email from auth."user" where id = $1', [
    userId,
  ])
  const email = rows[0]?.email
  if (!email) return
  const token = confirmToken(deps.secret, userId, email, deps.now())
  await deps.mailer.send({
    to: email,
    subject: 'Confirm your email address',
    text: [
      'Open this link to confirm your email address. You need to do this before you pay:',
      `${deps.origin}/confirm-email?token=${token}`,
      `The link expires in ${CONFIRM_HOURS} hours. If you did not create an account, ignore this message.`,
    ].join('\n\n'),
  })
}

// Marks the address confirmed when the link is genuine, in date and still for this account's address.
export async function confirmEmail(pool: Pool, secret: string, token: string, now: Date): Promise<boolean> {
  const [userId, until, given, extra] = token.split('.')
  const expires = Number(until)
  if (extra !== undefined || !userId || !given || !/^[0-9a-f-]{36}$/.test(userId)) return false
  if (!Number.isSafeInteger(expires) || expires < now.getTime()) return false
  const { rows } = await pool.query<{ email: string }>('select email from auth."user" where id = $1', [
    userId,
  ])
  const email = rows[0]?.email
  if (!email) return false
  const expected = Buffer.from(signature(secret, userId, email, expires))
  const offered = Buffer.from(given)
  if (offered.length !== expected.length || !timingSafeEqual(offered, expected)) return false
  await pool.query('update auth."user" set "emailVerified" = true, "updatedAt" = now() where id = $1', [
    userId,
  ])
  return true
}
