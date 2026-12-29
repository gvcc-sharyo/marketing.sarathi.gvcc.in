import type { z } from 'zod'
import type { orderSelection } from '../../api/schemas'

// What the customer has chosen so far in the shop. It lives in this browser tab only (sessionStorage) until they pay:
// the server prices the order itself from these choices when they press Pay.

export type ServiceKey = 'seo' | 'geo' | 'aeo'
export type PlatformKey = 'meta' | 'google' | 'linkedin' | 'x'
export type ToolKey = 'canva' | 'runway' | 'higgsfield'
export type ContentSource = 'own' | 'ai' | 'both'

export interface PlatformChoice {
  key: PlatformKey
  organic: boolean
  paid: boolean
  adCapInr: number
}

export interface Draft {
  services: ServiceKey[]
  campaigns: boolean
  platforms: PlatformChoice[]
  content: ContentSource
  aiTools: ToolKey[]
  goal: string
  aiCapInr: number
  askAboveInr: number
}

export const GOALS = [
  'More sales or orders',
  'More enquiries and leads',
  'More people who know us',
  'More followers',
] as const

export const emptyDraft = (): Draft => ({
  services: [],
  campaigns: false,
  platforms: [],
  content: 'own',
  aiTools: ['canva', 'runway', 'higgsfield'],
  goal: 'More enquiries and leads',
  aiCapInr: 6000,
  askAboveInr: 500,
})

const keyFor = (brandId: string) => `order-draft:${brandId}`

export function loadDraft(brandId: string): Draft {
  try {
    const raw = window.sessionStorage.getItem(keyFor(brandId))
    if (!raw) return emptyDraft()
    const parsed = JSON.parse(raw) as Partial<Draft>
    return { ...emptyDraft(), ...parsed }
  } catch {
    return emptyDraft()
  }
}

export function saveDraft(brandId: string, draft: Draft): void {
  try {
    window.sessionStorage.setItem(keyFor(brandId), JSON.stringify(draft))
  } catch {
    // Private browsing may refuse storage; the choices then last until the page is left.
  }
}

export function clearDraft(brandId: string): void {
  try {
    window.sessionStorage.removeItem(keyFor(brandId))
  } catch {
    // nothing to clear
  }
}

export type Selection = z.infer<typeof orderSelection>

// While paid ads are not on sale every platform chosen is for posts, whatever an older draft in this tab says.
export function onSale(draft: Draft, paidAds: boolean): Draft {
  if (paidAds) return draft
  const platforms = draft.platforms.map((p) => ({ key: p.key, organic: true, paid: false, adCapInr: 0 }))
  return { ...draft, platforms }
}

// What is already running is never bought again, whatever an older choice in this tab says: the server refuses the
// whole order for it, and its box can no longer be unticked. Campaigns go off if that leaves no platform.
export function notRunning(draft: Draft, services: { key: string; bought: boolean }[]): Draft {
  const running = new Set(services.filter((s) => s.bought).map((s) => s.key))
  const platforms = draft.platforms.filter((p) => !running.has(p.key))
  const emptied = draft.platforms.length > 0 && platforms.length === 0
  return {
    ...draft,
    services: draft.services.filter((k) => !running.has(k)),
    platforms,
    campaigns: draft.campaigns && !emptied,
  }
}

// The words the server takes: platforms only when campaigns are on; the AI settings only when AI makes content.
export function selectionOf(draft: Draft): Selection {
  const ai = draft.content !== 'own'
  const platforms = draft.campaigns ? draft.platforms : []
  return {
    services: draft.services,
    platforms: platforms.map((p) => ({
      key: p.key,
      organic: p.organic,
      paid: p.paid,
      ...(p.paid ? { adCapInr: p.adCapInr } : {}),
    })),
    content: draft.content,
    aiTools: ai ? draft.aiTools : [],
    ...(draft.campaigns ? { goal: draft.goal } : {}),
    ...(ai ? { aiCapInr: draft.aiCapInr, askAboveInr: draft.askAboveInr } : {}),
  }
}

export interface PricedKey {
  key: string
  name: string
  priceInrMicros: string | null
}

export interface EstimateLine {
  key: string
  label: string
  micros: bigint
}

export interface Estimate {
  lines: EstimateLine[]
  subtotal: bigint
  gst: bigint
  total: bigint
}

const PAISE = 10_000n

// The same sums the server does, so the screen shows what the server will charge. The server stays the authority.
export function estimate(draft: Draft, catalogue: PricedKey[], gstPercent: number): Estimate {
  const price = (key: string): { name: string; micros: bigint } | null => {
    const s = catalogue.find((c) => c.key === key)
    return s && s.priceInrMicros !== null ? { name: s.name, micros: BigInt(s.priceInrMicros) } : null
  }
  const lines: EstimateLine[] = []
  const add = (key: string, label?: string) => {
    const p = price(key)
    if (p) lines.push({ key, label: label ?? p.name, micros: p.micros })
  }
  for (const key of draft.services) add(key)
  if (draft.campaigns) for (const p of draft.platforms) add(p.key)
  if (draft.content !== 'own') add('content', 'AI content credit')
  const subtotal = lines.reduce((sum, l) => sum + l.micros, 0n)
  const gst = ((subtotal * BigInt(gstPercent) + 50n * PAISE) / (100n * PAISE)) * PAISE
  return { lines, subtotal, gst, total: subtotal + gst }
}

export function platformsWithoutChoice(draft: Draft): boolean {
  return draft.campaigns && draft.platforms.length === 0
}
