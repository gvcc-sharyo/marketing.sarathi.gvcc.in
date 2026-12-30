import { ApiError } from '../api/client'

// The words on the Spending screen (docs/mockups/spending.html).

export const SPENDING_INTRO =
  'Your monthly fee is paid up front. It covers all your agents’ work. Your spending limit covers only what costs extra, such as AI content.'
export const LIMITS_HELP =
  'The bar is what is used this month. It starts again from nothing when the month turns.'
export const NOTHING_SPENT = 'Nothing has been spent against your limits yet.'
export const NO_LIMITS =
  'You have no limit to set yet. It appears here once you order something that costs extra, such as AI content.'
export const ALERTS_HELP =
  'You are told here, in the app. Email comes once email sending is set up. Each alert is sent once per month.'
export const ALERT_ROWS = [
  { key: 'alertAt50', label: '50% of a limit', help: 'Tell me when a limit reaches 50%' },
  { key: 'alertAt80', label: '80% of a limit', help: 'Tell me when a limit reaches 80%' },
  { key: 'alertAt100', label: '100% of a limit', help: 'Tell me when a limit reaches 100%' },
  {
    key: 'alertEarly',
    label: 'Early warning',
    help: 'When I am on pace to reach a limit before the month ends',
  },
  { key: 'alertLowCredit', label: 'Low AI credit', help: 'When your AI credit falls below ₹200' },
  {
    key: 'alertWaiting',
    label: 'Waiting decisions',
    help: 'When something that spends money has waited a day',
  },
] as const
export type AlertKey = (typeof ALERT_ROWS)[number]['key']

export const ON_LIMIT_ROWS = [
  {
    key: 'pause_and_ask',
    label: 'Pause that work and ask me (recommended)',
    help: 'Nothing is spent above your limit.',
  },
  {
    key: 'keep_posting',
    label: 'Keep posting what is approved, make nothing new',
    help: 'Nothing new that costs extra until you raise the limit.',
  },
] as const

export const LIMIT_NOTE = 'A limit is a cap you set. Raising or lowering it costs nothing.'
// Only for a business that has an ad limit: paid ads are not on sale.
export const AD_LIMIT_NOTE =
  'The ad limit is what you allow to be paid to the ad platform; you pay the platform yourself.'
export const AD_FOOTNOTE =
  'Ad spend is paid by you to the ad platform. It is shown here so you see everything in one place.'
export const NOT_USED_YET = 'Not used yet'

export const LIMIT_NAMES = {
  ai: 'AI content',
  overall: 'Overall limit',
} as const
export const LIMIT_SUB = {
  ai: 'Pictures made for you',
  overall: 'Everything that costs extra',
} as const

export function adName(platformName: string): string {
  return `${platformName} ads`
}
export function adSub(platformName: string): string {
  return `Paid to ${platformName} from your ad account`
}

export function percentOf(usedMicros: string, limitInr: number): number {
  if (limitInr <= 0) return 0
  const used = BigInt(usedMicros)
  const limit = BigInt(limitInr) * 1_000_000n
  const whole = Number((used * 1000n) / limit) / 10
  return Math.min(100, Math.round(whole))
}

export function resetsLine(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  return `Resets on ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d)}`
}

export function settingProblem(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return 'The platform could not be reached. Try again.'
  if (error instanceof ApiError && error.status === 403)
    return 'Only the owner and brand admins can change this.'
  return 'That could not be saved. Try again in a moment.'
}

// A limit typed as whole rupees; null with the reason when it is not one.
export function parseLimit(text: string): { ok: true; value: number } | { ok: false; why: string } {
  const clean = text.replace(/[,\s₹]/g, '')
  if (clean === '') return { ok: false, why: 'Type the amount in rupees.' }
  if (!/^\d+$/.test(clean)) return { ok: false, why: 'Use whole rupees, like 6000.' }
  const value = Number(clean)
  if (value > 100_000_000)
    return { ok: false, why: 'That is more than the most that can be set (₹10,00,00,000).' }
  return { ok: true, value }
}

// "₹6,000 for AI content, ₹20,000 for Meta ads, and ₹30,000 for both together": the limits in force, in a sentence.
// Null when there is nothing to name.
export function limitsSentence(
  limits: {
    ai: { limitInr: number } | null
    ads: Array<{ platform: string; limitInr: number }>
    overall: { limitInr: number } | null
  } | null,
  platformName: (key: string) => string,
  rupees: (inr: number) => string,
): string | null {
  if (limits === null) return null
  const parts = [
    ...(limits.ai ? [`${rupees(limits.ai.limitInr)} for AI content`] : []),
    ...limits.ads.map((a) => `${rupees(a.limitInr)} for ${platformName(a.platform)} ads`),
  ]
  if (parts.length === 0) return null
  if (parts.length === 1 || limits.overall === null) return parts.join(' and ')
  const together = parts.length === 2 ? 'both together' : 'all together'
  return `${parts.join(', ')}, and ${rupees(limits.overall.limitInr)} for ${together}`
}

// Where the month ends up at today's pace, said only when there is something to say.
export function paceLine(
  usedInrMicros: string,
  expectedInrMicros: string,
  limitInr: number,
  rupees: (micros: string) => string,
): string | null {
  if (BigInt(usedInrMicros) === 0n) return null
  const over = BigInt(expectedInrMicros) > BigInt(limitInr) * 1_000_000n
  return `At today’s pace the month ends at ${rupees(expectedInrMicros)}${over ? ', which is over this limit' : ''}.`
}

const TOOL_NAMES: Record<string, string> = {
  canva: 'Canva',
  runway: 'Runway',
  higgsfield: 'Higgsfield',
  platform: 'Picture maker',
}
export const sourceName = (source: string, platformName: (key: string) => string): string =>
  TOOL_NAMES[source] ?? platformName(source)

const LIMIT_WORDS = (limit: string, platformName: (key: string) => string): string =>
  limit === 'ai'
    ? 'AI content'
    : limit === 'overall'
      ? 'your overall limit'
      : `${platformName(limit.slice(4))} ads`

// One alert already told this month, in a sentence.
export function alertLine(kind: string, limit: string, platformName: (key: string) => string): string {
  const what = LIMIT_WORDS(limit, platformName)
  if (kind === 'lowCredit') return 'Your AI credit fell below ₹200.'
  if (kind === 'early') return `On pace to reach the limit for ${what} before the month ends.`
  const percent = kind === 'at50' ? 50 : kind === 'at80' ? 80 : 100
  return `${what === 'your overall limit' ? 'Your overall limit' : what} reached ${percent}%.`
}

export const LIMITS_PACE_HELP =
  'The bar is what is used. The dashed line is where you will be at the end of the month at today’s pace.'

export const CREDIT_HELP =
  'Money you have added for pictures made by AI. It is used up only when something is made.'
export const CREDIT_LOW = 'Your AI credit is running low.'
export const CREDIT_GONE = 'Your AI credit is used up. Nothing new is made with AI until you top up.'
export const TOP_UP = 'Top up AI credit'
