import { describe, expect, it } from 'vitest'
import { CHECKOUT_INCLUDES, CONTENT_SOURCES, INCLUDES, SERVICE_SUB } from '../src/screens/order/order-words'

// The words a customer reads while ordering say only what the product does.
describe('the words of the ordering screens', () => {
  const all = JSON.stringify([INCLUDES, SERVICE_SUB, CHECKOUT_INCLUDES, CONTENT_SOURCES])

  it('do not promise weekly checks, briefs or article drafts', () => {
    expect(all).not.toMatch(/weekly|every week|keyword brief|article draft/i)
    expect(all).toMatch(/every month/i)
  })

  it('say that videos are not made yet', () => {
    expect(CHECKOUT_INCLUDES.content).toContain('Video making is not open yet.')
    expect(CONTENT_SOURCES.find((s) => s.key === 'ai')?.text).toContain('Video making is not open yet.')
  })
})
