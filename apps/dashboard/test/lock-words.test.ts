import { describe, expect, it } from 'vitest'
import { codeMessage, signInMessage } from '../src/api/auth'
import { ApiError } from '../src/api/client'

describe('what a locked sign-in says', () => {
  const locked = new ApiError(429, 'x', 'Too many attempts.')
  it.each([signInMessage, codeMessage])('says how long, and that the lock lifts by itself', (words) => {
    expect(words(locked)).toContain('up to 15 minutes, then the lock lifts by itself')
  })
})
