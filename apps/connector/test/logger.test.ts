import { describe, expect, it } from 'vitest'
import { createLog } from '../src/logger.ts'

describe('the log', () => {
  it('holds only the listed fields and the name of an error, never a token', () => {
    const lines: string[] = []
    const log = createLog((l) => lines.push(l))
    const TOKEN = 'EAAB-fake-access-token-0123456789'
    log(
      'publish_failed',
      { brandId: 'b', platform: 'instagram', token: TOKEN, accessToken: TOKEN } as never,
      new Error(`bad ${TOKEN}`),
    )
    const line = lines.join('\n')
    expect(line).not.toContain(TOKEN)
    expect(JSON.parse(line)).toMatchObject({
      event: 'publish_failed',
      brandId: 'b',
      platform: 'instagram',
      error: 'Error',
    })
    expect(JSON.parse(line)).not.toHaveProperty('token')
  })
})
