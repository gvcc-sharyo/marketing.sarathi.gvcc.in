import type { ModelRequest, ModelUsage } from '../model.ts'

export interface GuardPrice {
  // Micro-USD per million tokens, and per web search.
  inputMicros: bigint
  outputMicros: bigint
  searchMicros: bigint
}

const MILLION = 1_000_000n
// What one web search may add to the input: its results are read by the model.
const INPUT_TOKENS_PER_SEARCH = 8000

const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b

// The cost ceiling of one report. It adds up what each reply cost and refuses a call whose worst case (its
// output limit, the input it can see and every search it may run) would pass the ceiling. The real cost is
// still the cost ledger's; this only keeps a run from going past what the owner allowed.
export class CostGuard {
  private readonly ceiling: bigint
  private readonly prices: Record<string, GuardPrice>
  private total = 0n

  constructor(ceilingMicros: bigint, prices: Record<string, GuardPrice>) {
    this.ceiling = ceilingMicros
    this.prices = prices
  }

  worstCase(request: ModelRequest): bigint {
    const price = this.prices[request.model]
    // A model with no known price cannot be afforded.
    if (!price) return this.ceiling + 1n
    // A Claude web search and a Gemini Google Search are each priced per search (the price row's search_micros).
    const searches = (request.tools ?? [])
      .filter((t) => t.type === 'web_search_20260209' || t.type === 'google_search')
      .reduce((sum, t) => sum + t.maxUses, 0)
    const chars = (request.system?.length ?? 0) + JSON.stringify(request.messages).length
    const inputTokens = BigInt(Math.ceil(chars / 3) + searches * INPUT_TOKENS_PER_SEARCH)
    const tokens = inputTokens * price.inputMicros + BigInt(request.maxTokens) * price.outputMicros
    return ceilDiv(tokens, MILLION) + BigInt(searches) * price.searchMicros
  }

  canAfford(request: ModelRequest): boolean {
    return this.total + this.worstCase(request) <= this.ceiling
  }

  // Several calls started together: every one of them may reach its worst case, so the room for all must be there.
  canAffordAll(request: ModelRequest, times: number): boolean {
    return this.total + this.worstCase(request) * BigInt(times) <= this.ceiling
  }

  // Cache tokens are counted at the full input price: a little over, never under.
  record(model: string, usage: ModelUsage): void {
    const price = this.prices[model]
    if (!price) return
    const input = BigInt(usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens)
    const tokens = input * price.inputMicros + BigInt(usage.outputTokens) * price.outputMicros
    this.total += ceilDiv(tokens, MILLION) + BigInt(usage.serverToolSearches ?? 0) * price.searchMicros
  }

  spent(): bigint {
    return this.total
  }
}
