import { randomBytes } from 'node:crypto'
import type { Pool } from '@mkt/db'
import { AppError } from '../errors.ts'
import type { Auth } from './options.ts'
import { createUserWithPassword, removeAfterFailure } from './users.ts'

// The address name of a business: its name in lower case, letters and digits, other runs of characters one '-'.
export function slugOf(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '')
  return slug.length >= 3 ? slug : `business-${slug}`.replace(/-$/, '')
}

// The website as an https:// address with no path tricks; a bare "greenleaf.example" is accepted and made https.
export function siteOf(raw: string): string {
  const text = raw.trim()
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new AppError(400, 'invalid_request', 'That website address is not valid.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new AppError(400, 'invalid_request', 'The website address must start with https:// or http://')
  if (!url.hostname.includes('.') || url.username || url.password)
    throw new AppError(400, 'invalid_request', 'That website address is not valid.')
  return `${url.protocol}//${url.hostname}${url.pathname === '/' ? '' : url.pathname}`.slice(0, 300)
}

export interface SignedUp {
  userId: string
  brandId: string
}

// A visitor makes their own account and business. The account is made first and removed again if the business
// cannot be made, so nobody is left with an account and nothing to sign in to. A taken address name gets a short
// random ending instead of failing: the visitor never sees or chooses it.
export async function signUp(
  auth: Auth,
  pool: Pool,
  input: {
    name: string
    email: string
    password: string
    businessName: string
    siteUrl: string
    // False where the address has to be confirmed by a link before paying.
    emailVerified?: boolean
  },
): Promise<SignedUp> {
  // A bad website address is refused before any account is made.
  siteOf(input.siteUrl)
  const { id: userId } = await createUserWithPassword(auth, {
    email: input.email,
    name: input.name,
    password: input.password,
    emailVerified: input.emailVerified ?? true,
  })
  try {
    const brandId = await addBusiness(pool, userId, input)
    return { userId, brandId }
  } catch (error) {
    await removeAfterFailure(auth, userId, error, 'sign up: user {id} left behind after a failed business')
    throw error
  }
}

// A business for a person who already has an account: its address name is made from its name, and a taken one gets
// a short random ending instead of failing, so the person never sees or chooses it.
export async function addBusiness(
  pool: Pool,
  userId: string,
  input: { businessName: string; siteUrl: string },
): Promise<string> {
  const site = siteOf(input.siteUrl)
  const base = slugOf(input.businessName)
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const slug = attempt === 0 ? base : `${base.slice(0, 54)}-${randomBytes(2).toString('hex')}`
    try {
      const made = await pool.query<{ id: string }>('select app.sign_up_business($1, $2, $3, $4) as id', [
        userId,
        input.businessName,
        slug,
        site,
      ])
      return made.rows[0]!.id
    } catch (error) {
      if ((error as { code?: string }).code !== '23505') throw error
    }
  }
  throw new AppError(409, 'slug_taken', 'That business name could not be used. Try a slightly different one.')
}
