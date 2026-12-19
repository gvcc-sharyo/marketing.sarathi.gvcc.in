import { describe, expect, it } from 'vitest'
import type { ModelRequest } from '../src/model.ts'
import { CostGuard } from '../src/report/budget.ts'

const PRICE = { inputMicros: 3_000_000n, outputMicros: 15_000_000n, searchMicros: 10_000n }
const request = (over: Partial<ModelRequest> = {}): ModelRequest => ({
  model: 'm',
  system: 'x'.repeat(300),
  maxTokens: 3000,
  messages: [{ role: 'user', content: 'y'.repeat(300) }],
  ...over,
})
const probe = request({ tools: [{ type: 'web_search_20260209', maxUses: 2 }] })

describe('CostGuard', () => {
  it('prices a call at its worst case: the output limit, the input it can see and every search it may run', () => {
    const guard = new CostGuard(10_000_000n, { m: PRICE })
    const plain = guard.worstCase(request())
    const searching = guard.worstCase(probe)
    // Two searches add their own price and the input their results bring.
    expect(searching - plain).toBeGreaterThan(20_000n)
    // 3000 output tokens at 15 USD per million alone is 45,000 micro-USD.
    expect(plain).toBeGreaterThanOrEqual(45_000n)
  })

  it('refuses a call whose worst case would pass the ceiling, and allows one below it', () => {
    const guard = new CostGuard(100_000n, { m: PRICE })
    expect(guard.canAfford(request())).toBe(true)
    expect(guard.canAfford(probe)).toBe(false)
  })

  it('counts what has been spent against the ceiling', () => {
    const guard = new CostGuard(120_000n, { m: PRICE })
    expect(guard.canAfford(request())).toBe(true)
    guard.record('m', {
      inputTokens: 10_000,
      outputTokens: 3000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      serverToolSearches: 2,
    })
    // 10k in (30,000) + 3k out (45,000) + 2 searches (20,000) = 95,000
    expect(guard.spent()).toBe(95_000n)
    expect(guard.canAfford(request())).toBe(false)
  })

  it('cannot afford a model it has no price for', () => {
    const guard = new CostGuard(10_000_000n, { m: PRICE })
    expect(guard.canAfford(request({ model: 'other' }))).toBe(false)
  })
})
