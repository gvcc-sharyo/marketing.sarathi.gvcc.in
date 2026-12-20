import type { PoolClient } from '@mkt/db'
import { boughtSelection } from '../routes/accounts.ts'

// The customer's spending limits (docs/mockups/spending.html): what AI content and ads may cost in a month, and
// both together. The AI limit and the ad limits start as the amounts chosen when ordering; the customer may change
// them (the ad limits in app.ad_cap, the AI and overall limits in app.spend_setting). Nothing on the platform spends
// against a limit yet (no AI tool or ad is run), so what has been used is always nothing, and the settings below are
// kept for when something does.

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
  // Null when no AI content was bought (the customer uses their own pictures and videos).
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
  const ai = selection.content === 'own' ? null : { limitInr: row?.ai_cap_inr ?? selection.aiCapInr ?? 0 }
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

// What has been used this month, in rupee micros. Nothing is spent on AI tools or ads yet, so it is nothing; the
// slices that run them record what they spend and this reads it.
export interface Used {
  aiInrMicros: bigint
  adsInrMicros: Map<string, bigint>
}
export function usedIn(): Used {
  return { aiInrMicros: 0n, adsInrMicros: new Map() }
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
