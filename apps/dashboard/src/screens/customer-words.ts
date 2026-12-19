// The words a self-serve customer meets (docs/mockups). No system words: no "run", "job" or "hash".

// The catalogue is fixed (migration 0040); the core sends keys.
export const SERVICE_NAMES: Record<string, string> = {
  seo: 'SEO',
  geo: 'GEO',
  aeo: 'AEO',
  meta: 'Meta campaigns',
  google: 'Google campaigns',
  linkedin: 'LinkedIn campaigns',
  x: 'X campaigns',
  content: 'AI content',
}

export const serviceName = (key: string): string => SERVICE_NAMES[key] ?? key

// Whole rupees with Indian grouping, from the core's millionths (₹3,321,000,000 millionths is ₹3,321).
export function formatRupees(inrMicros: string): string {
  const micros = BigInt(inrMicros)
  const whole = (micros + 500_000n) / 1_000_000n
  const digits = whole.toString()
  const last3 = digits.slice(-3)
  const rest = digits.slice(0, -3)
  const grouped = rest === '' ? last3 : `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}`
  return `₹${grouped}`
}

export type BusinessState = 'working' | 'setting_up' | 'stopped' | 'other'

export function businessState(status: string, stopped: boolean): { label: string; kind: BusinessState } {
  if (stopped) return { label: 'Stopped by you', kind: 'stopped' }
  if (status === 'active') return { label: 'Working', kind: 'working' }
  if (status === 'onboarding') return { label: 'Setting up', kind: 'setting_up' }
  if (status === 'paused') return { label: 'Paused', kind: 'stopped' }
  return { label: status.charAt(0).toUpperCase() + status.slice(1), kind: 'other' }
}
