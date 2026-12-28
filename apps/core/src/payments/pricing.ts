import { z } from 'zod'

// What a customer chose, and what it costs. The server prices every order itself from the catalogue: the browser
// sends choices, never amounts.

export const SEARCH_SERVICES = ['seo', 'geo', 'aeo'] as const
export const PLATFORM_KEYS = ['meta', 'google', 'linkedin', 'x'] as const
export const AI_TOOLS = ['canva', 'runway', 'higgsfield'] as const

export const selectionSchema = z.strictObject({
  services: z.array(z.enum(SEARCH_SERVICES)).max(3),
  platforms: z
    .array(
      z.strictObject({
        key: z.enum(PLATFORM_KEYS),
        organic: z.boolean(),
        paid: z.boolean(),
        // The monthly ad cap the customer sets, in whole rupees; the customer pays the platform directly.
        adCapInr: z.number().int().min(0).max(100_000_000).optional(),
      }),
    )
    .max(4),
  content: z.enum(['own', 'ai', 'both']),
  aiTools: z.array(z.enum(AI_TOOLS)).max(3),
  goal: z.string().trim().max(500).optional(),
  // The most AI content may cost in a month, and the batch size above which the customer is asked first; whole rupees.
  aiCapInr: z.number().int().min(0).max(100_000_000).optional(),
  askAboveInr: z.number().int().min(0).max(100_000_000).optional(),
})
export type Selection = z.infer<typeof selectionSchema>

export interface PricedService {
  key: string
  name: string
  priceInrMicros: bigint | null
}

export interface Line {
  serviceKey: string
  label: string
  amountInrMicros: bigint
}

export interface Quote {
  lines: Line[]
  subtotalInrMicros: bigint
  gstPercent: number
  gstInrMicros: bigint
  totalInrMicros: bigint
}

const PAISE = 10_000n // micros in one paisa

export class PricingError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

// Whole paise: the provider takes paise, and a receipt that does not add up is a dispute.
export function gstOf(subtotalInrMicros: bigint, gstPercent: number): bigint {
  const exact = subtotalInrMicros * BigInt(gstPercent)
  const paise = (exact + 50n * PAISE) / (100n * PAISE)
  return paise * PAISE
}

export function quote(selection: Selection, catalogue: PricedService[], gstPercent: number): Quote {
  const byKey = new Map(catalogue.map((s) => [s.key, s]))
  const lines: Line[] = []
  const add = (key: string, label?: string) => {
    const s = byKey.get(key)
    if (!s) throw new PricingError('unknown_service', `There is no service called ${key}.`)
    if (s.priceInrMicros === null) {
      throw new PricingError('not_for_sale', `${s.name} has no price set yet.`)
    }
    lines.push({ serviceKey: key, label: label ?? s.name, amountInrMicros: s.priceInrMicros })
  }
  const seen = new Set<string>()
  for (const key of selection.services) {
    if (seen.has(key)) throw new PricingError('invalid_choice', `${key} is chosen twice.`)
    seen.add(key)
    add(key)
  }
  for (const p of selection.platforms) {
    if (seen.has(p.key)) throw new PricingError('invalid_choice', `${p.key} is chosen twice.`)
    seen.add(p.key)
    if (!p.organic && !p.paid) {
      throw new PricingError('invalid_choice', 'Choose posts, paid ads or both for each platform.')
    }
    add(p.key)
  }
  if (selection.content !== 'own') add('content', 'AI content credit')
  if (lines.length === 0) throw new PricingError('empty_order', 'Choose at least one service.')
  const subtotal = lines.reduce((sum, l) => sum + l.amountInrMicros, 0n)
  const gst = gstOf(subtotal, gstPercent)
  return { lines, subtotalInrMicros: subtotal, gstPercent, gstInrMicros: gst, totalInrMicros: subtotal + gst }
}

export const paise = (micros: bigint): number => Number(micros / PAISE)

// The day in India (no daylight saving: always 5:30 ahead of UTC), as "2027-04-01". The invoice date, the service
// period and the financial year all go by it, so a payment just after midnight is not dated the day before.
export const indiaDate = (at: Date): string =>
  new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10)

// The financial year an invoice belongs to (April to March, as the GST rules number them): "2026-27".
export function financialYear(at: Date): string {
  const [y, m] = indiaDate(at).split('-').map(Number) as [number, number]
  const start = m >= 4 ? y : y - 1
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`
}

// The printed number (owner, R243): the financial year written short ("2026-27" becomes 2627) and a six-digit serial,
// so "INV/2627/000001" stays within the 16 characters CGST Rule 46 allows. `fy` is the counter's key, unchanged.
export function invoiceNumber(prefix: string, fy: string, n: number): string {
  return `${prefix}/${fy.slice(2, 4)}${fy.slice(5, 7)}/${String(n).padStart(6, '0')}`
}
