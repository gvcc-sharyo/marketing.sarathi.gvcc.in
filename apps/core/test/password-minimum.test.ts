import { describe, expect, it } from 'vitest'
import { authOptions, type AuthDeps } from '../src/auth/options.ts'
import { PASSWORD_MIN } from '../src/auth/policy.ts'

const deps = {
  pool: {} as never,
  secret: 's'.repeat(32),
  baseURL: 'https://app.example.test',
  mailer: { send: async () => {} },
  audit: { record: async () => {} } as never,
  limiter: {} as never,
} as unknown as AuthDeps

describe('the password minimum of the sign-in library', () => {
  it('is 12 unless the deployment sets another', () => {
    expect(PASSWORD_MIN).toBe(12)
    expect(authOptions(deps).emailAndPassword?.minPasswordLength).toBe(12)
  })
  it('follows the deployment’s setting', () => {
    expect(authOptions({ ...deps, passwordMin: 5 }).emailAndPassword?.minPasswordLength).toBe(5)
  })
})
