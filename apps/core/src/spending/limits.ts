import type { PoolClient } from '@mkt/db'
import { boughtSelection } from '../routes/accounts.ts'
import { hasBoughtCredit, STARTING_CREDIT_INR } from './credit.ts'

// The customer's spending limits (docs/mockups/spending.html): what AI content and ads may cost in a month, and
// both together. The AI limit and the ad limits start as the amounts chosen when ordering; the customer may change
// them (the ad limits in app.ad_cap, the AI and overall limits in app.spend_setting). AI making is also paid from the
// prepaid credit (credit.ts): a limit caps a month, the credit is what there is to spend at all. No ad is run yet.

export const ON_LIMIT = ['pause_and_ask', 'keep_posting'] as const
export type OnLimit = (typeof ON_LIMIT)[number]

export interface SpendSettings {
  alertAt50: boolean
  alertAt80: boolean
  alertAt100: boolean
  alertEarly: boolean
  alertLowCredit: boolean
  alertWaiting: boolean
  onLimit: OnLimit
}

export const DEFAULT_SETTINGS: SpendSettings = {
  alertAt50: false,
  alertAt80: true,
  alertAt100: true,
  alertEarly: true,
  alertLowCredit: true,
  alertWaiting: true,
  onLimit: 'pause_and_ask',
}

export interface SettingRow {
  ai_cap_inr: number | null
  overall_cap_inr: number | null
  alert_at_50: boolean
  alert_at_80: boolean
  alert_at_100: boolean
  alert_early: boolean
  alert_low_credit: boolean
  alert_waiting: boolean
  on_limit: OnLimit
}

export async function settingRow(client: PoolClient, brandId: string): Promise<SettingRow | null> {
  const found = await client.query<SettingRow>(
    `select ai_cap_inr, overall_cap_inr, alert_at_50, alert_at_80, alert_at_100, alert_early, alert_low_credit,
            alert_waiting, on_limit from app.spend_setting where brand_id = $1`,
    [brandId],
  )
  return found.rows[0] ?? null
}

export const settingsOf = (row: SettingRow | null): SpendSettings =>
  row === null
    ? DEFAULT_SETTINGS
    : {
        alertAt50: row.alert_at_50,
        alertAt80: row.alert_at_80,
        alertAt100: row.alert_at_100,
        alertEarly: row.alert_early,
        alertLowCredit: row.alert_low_credit,
        alertWaiting: row.alert_waiting,
        onLimit: row.on_limit,
      }

export interface Limits {
  // Null when no AI content was bought (the customer uses their own pictures and videos, and never topped up).
  ai: { limitInr: number } | null
  ads: Array<{ platform: string; limitInr: number }>
  // Null when nothing that costs extra was bought.
  overall: { limitInr: number; chosen: boolean } | null
}

// The limits in force: what the customer set, else what they chose when ordering. Null when nothing is bought yet.
export async function limitsFor(client: PoolClient, brandId: string): Promise<Limits | null> {
  const selection = await boughtSelection(client, brandId)
  if (!selection) return null
  const caps = await client.query<{ platform: string; monthly_cap_inr: number }>(
    'select platform, monthly_cap_inr from app.ad_cap where brand_id = $1',
    [brandId],
  )
  const capOf = new Map(caps.rows.map((c) => [c.platform, c.monthly_cap_inr]))
  const row = await settingRow(client, brandId)
  const own = selection.content === 'own'
  const ai =
    own && !(await hasBoughtCredit(client, brandId))
      ? null
      : { limitInr: row?.ai_cap_inr ?? selection.aiCapInr ?? (own ? STARTING_CREDIT_INR : 0) }
  const ads = selection.platforms
    .filter((p) => p.paid)
    .map((p) => ({ platform: p.key, limitInr: capOf.get(p.key) ?? p.adCapInr ?? 0 }))
  if (ai === null && ads.length === 0) return { ai, ads, overall: null }
  const sum = (ai?.limitInr ?? 0) + ads.reduce((total, a) => total + a.limitInr, 0)
  return {
    ai,
    ads,
    overall: { limitInr: row?.overall_cap_inr ?? sum, chosen: row?.overall_cap_inr != null },
  }
}

// What has been spent in a month (UTC calendar month, from <= at < to), in rupee micros, from the ledger.
export interface Used {
  aiInrMicros: bigint
  adsInrMicros: Map<string, bigint>
  // Each source (canva, runway, higgsfield, meta, ...) with what it cost, for "Where it went".
  bySource: Array<{ kind: 'ai' | 'ads'; source: string; inrMicros: bigint }>
}
export async function usedIn(client: PoolClient, brandId: string, from: Date, to: Date): Promise<Used> {
  const { rows } = await client.query<{ kind: 'ai' | 'ads'; source: string; micros: string }>(
    `select kind, source, sum(amount_inr_micros)::text as micros from app.spend_entry
      where brand_id = $1 and at >= $2 and at < $3 group by kind, source order by kind, source`,
    [brandId, from, to],
  )
  const used: Used = { aiInrMicros: 0n, adsInrMicros: new Map(), bySource: [] }
  for (const r of rows) {
    const micros = BigInt(r.micros)
    used.bySource.push({ kind: r.kind, source: r.source, inrMicros: micros })
    if (r.kind === 'ai') used.aiInrMicros += micros
    else used.adsInrMicros.set(r.source, (used.adsInrMicros.get(r.source) ?? 0n) + micros)
  }
  return used
}

export const adsTotal = (used: Used): bigint => [...used.adsInrMicros.values()].reduce((a, b) => a + b, 0n)

// Where the month will end up at today's pace: what is used, spread over the whole month. Before a fifth of the month
// has passed a pace means nothing (one purchase on day one is not a trend), and for a month that is over, it is what
// was used.
export function expectedByEnd(usedInrMicros: bigint, from: Date, to: Date, now: Date): bigint {
  const total = to.getTime() - from.getTime()
  const elapsed = now.getTime() - from.getTime()
  if (elapsed >= total) return usedInrMicros
  if (elapsed * 5 < total) return usedInrMicros
  return (usedInrMicros * BigInt(total)) / BigInt(elapsed)
}

export type AlertKind = 'at50' | 'at80' | 'at100' | 'early' | 'lowCredit' | 'waiting'

// Which alerts are due: a limit crossed that the customer asked to hear about and has not heard about this month, or
// the early warning when the month's pace would cross a limit before it ends. Pure, so the rule is plain to read; it
// acts once something records spending.
export function alertsDue(input: {
  settings: SpendSettings
  limitInrMicros: bigint
  usedInrMicros: bigint
  expectedByEndInrMicros: bigint
  alreadySent: ReadonlySet<AlertKind>
}): AlertKind[] {
  const { settings, limitInrMicros, usedInrMicros, expectedByEndInrMicros, alreadySent } = input
  if (limitInrMicros <= 0n) return []
  const due: AlertKind[] = []
  const crossed = (percent: bigint) => usedInrMicros * 100n >= limitInrMicros * percent
  if (settings.alertAt50 && crossed(50n)) due.push('at50')
  if (settings.alertAt80 && crossed(80n)) due.push('at80')
  if (settings.alertAt100 && crossed(100n)) due.push('at100')
  if (settings.alertEarly && !crossed(100n) && expectedByEndInrMicros >= limitInrMicros) due.push('early')
  return due.filter((kind) => !alreadySent.has(kind))
}
