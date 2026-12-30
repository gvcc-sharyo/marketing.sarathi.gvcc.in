import type { PoolClient } from '@mkt/db'
import { brandAdminsOf, platformOwnersOf } from '../notify/recipients.ts'
import { enqueueNotification } from '../notify/notifications.ts'
import { LOW_CREDIT_INR, readCredit } from './credit.ts'
import {
  adsTotal,
  alertsDue,
  expectedByEnd,
  limitsFor,
  settingRow,
  settingsOf,
  usedIn,
  type AlertKind,
  type Limits,
  type OnLimit,
  type Used,
} from './limits.ts'

// The money ledger behind the Spending screen. Whatever runs an AI tool or an ad calls recordSpend when it costs
// something, and spendGate before it starts anything that would. Both read the limits the customer set, and AI making
// also needs the prepaid credit to cover it (credit.ts).

export type SpendKind = 'ai' | 'ads'
// 'platform' is the platform's own picture maker (code, no outside tool).
export const AI_SOURCES = ['canva', 'runway', 'higgsfield', 'platform'] as const
export const AD_SOURCES = ['meta', 'google', 'linkedin', 'x'] as const

export const monthKey = (d: Date): string =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
export const monthBounds = (now: Date): { from: Date; to: Date } => ({
  from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  to: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
})

export type LimitKey = 'ai' | 'overall' | `ads-${string}`

// Every limit in force with what it covers and what is used of it.
function rowsOf(
  limits: Limits,
  used: Used,
): Array<{ key: LimitKey; limitInr: number; usedInrMicros: bigint }> {
  const out: Array<{ key: LimitKey; limitInr: number; usedInrMicros: bigint }> = []
  if (limits.ai) out.push({ key: 'ai', limitInr: limits.ai.limitInr, usedInrMicros: used.aiInrMicros })
  for (const a of limits.ads)
    out.push({
      key: `ads-${a.platform}`,
      limitInr: a.limitInr,
      usedInrMicros: used.adsInrMicros.get(a.platform) ?? 0n,
    })
  if (limits.overall)
    out.push({
      key: 'overall',
      limitInr: limits.overall.limitInr,
      usedInrMicros: used.aiInrMicros + adsTotal(used),
    })
  return out
}
export { rowsOf as limitRows }

const inr = (n: number): bigint => BigInt(n) * 1_000_000n

export interface SpendInput {
  kind: SpendKind
  source: string
  amountInrMicros: bigint
  note?: string
  // The approved estimate this pays for: the ledger takes one entry per estimate, so it is never charged twice.
  estimateId?: string
}

export type GateAnswer =
  | { ok: true }
  | {
      ok: false
      reason: 'not_bought' | 'over_limit'
      // Which limit stops it, and what the customer chose for that moment.
      limit: LimitKey
      behaviour: OnLimit
    }
  | { ok: false; reason: 'no_credit'; limit: 'ai'; behaviour: OnLimit; balanceInrMicros: bigint }

// May this much be spent now? AI making may not when the prepaid credit does not cover it; nothing may when it would
// take what is used above a limit that covers it (the AI or the
// platform's own limit, or the overall one), or when the customer did not buy that kind of thing at all. A caller that
// is refused does not start the work; what it does next follows `behaviour`: "pause_and_ask" holds that work and asks
// the customer, "keep_posting" makes nothing new and lets what is approved still go out.
export async function spendGate(
  client: PoolClient,
  brandId: string,
  input: SpendInput,
  now: Date,
): Promise<GateAnswer> {
  const limits = await limitsFor(client, brandId)
  const behaviour = settingsOf(await settingRow(client, brandId)).onLimit
  const own: LimitKey = input.kind === 'ai' ? 'ai' : `ads-${input.source}`
  if (limits === null) return { ok: false, reason: 'not_bought', limit: own, behaviour }
  // Held to the end of the caller's transaction, so two things made at once see each other's spend: neither the same
  // credit nor the same room under a limit is used twice.
  if (input.kind === 'ai')
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`credit:${brandId}`])
  const { from, to } = monthBounds(now)
  const rows = rowsOf(limits, await usedIn(client, brandId, from, to))
  const mine = rows.find((r) => r.key === own)
  if (!mine) return { ok: false, reason: 'not_bought', limit: own, behaviour }
  if (input.kind === 'ai') {
    const { balanceInrMicros } = await readCredit(client, brandId, now)
    if (input.amountInrMicros > balanceInrMicros) {
      return { ok: false, reason: 'no_credit', limit: 'ai', behaviour, balanceInrMicros }
    }
  }
  for (const row of [mine, rows.find((r) => r.key === 'overall')]) {
    if (row && row.usedInrMicros + input.amountInrMicros > inr(row.limitInr)) {
      return { ok: false, reason: 'over_limit', limit: row.key, behaviour }
    }
  }
  return { ok: true }
}

// Records what was spent, then tells the customer about any limit it just brought them to (once a month each), if
// they asked to hear about it. Runs inside the caller's brand transaction: the entry and its alerts exist together.
export async function recordSpend(
  client: PoolClient,
  brandId: string,
  input: SpendInput,
  now: Date,
): Promise<{ alerts: Array<{ kind: AlertKind; limit: LimitKey }> }> {
  await client.query(
    `insert into app.spend_entry (brand_id, kind, source, amount_inr_micros, note, at, estimate_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      brandId,
      input.kind,
      input.source,
      input.amountInrMicros,
      input.note ?? null,
      now,
      input.estimateId ?? null,
    ],
  )
  return { alerts: await raiseAlerts(client, brandId, now) }
}

// The alerts that are due now and not yet told this month, written down and queued for the people who manage the
// business. The email goes out when email sending is set up; they are also listed on the Spending screen.
export async function raiseAlerts(
  client: PoolClient,
  brandId: string,
  now: Date,
): Promise<Array<{ kind: AlertKind; limit: LimitKey }>> {
  const limits = await limitsFor(client, brandId)
  if (limits === null) return []
  const settings = settingsOf(await settingRow(client, brandId))
  const { from, to } = monthBounds(now)
  const month = monthKey(now)
  const told = await client.query<{ kind: AlertKind; limit_key: string }>(
    'select kind, limit_key from app.spend_alert where brand_id = $1 and month = $2',
    [brandId, month],
  )
  const raised: Array<{ kind: AlertKind; limit: LimitKey }> = []
  const tell = async (kind: AlertKind, limit: LimitKey) => {
    const written = await client.query(
      `insert into app.spend_alert (brand_id, month, kind, limit_key) values ($1, $2, $3, $4)
       on conflict (brand_id, month, kind, limit_key) do nothing returning id`,
      [brandId, month, kind, limit],
    )
    if (written.rowCount === 0) return
    raised.push({ kind, limit })
    for (const userId of await managers(client, brandId)) {
      await enqueueNotification(client, {
        brandId,
        userId,
        kind: 'spend_alert',
        subject: { kind: 'spend', id: brandId },
      })
    }
  }
  for (const row of rowsOf(limits, await usedIn(client, brandId, from, to))) {
    const due = alertsDue({
      settings,
      limitInrMicros: inr(row.limitInr),
      usedInrMicros: row.usedInrMicros,
      expectedByEndInrMicros: expectedByEnd(row.usedInrMicros, from, to, now),
      alreadySent: new Set(told.rows.filter((t) => t.limit_key === row.key).map((t) => t.kind)),
    })
    for (const kind of due) await tell(kind, row.key)
  }
  if (settings.alertLowCredit && limits.ai) {
    const credit = await readCredit(client, brandId, now)
    if (credit.addedInrMicros > 0n && credit.balanceInrMicros < inr(LOW_CREDIT_INR)) {
      await tell('lowCredit', 'ai')
    }
  }
  return raised
}

// Those who may see spending: the business's admins; when it has none, the platform owners.
async function managers(client: PoolClient, brandId: string): Promise<string[]> {
  const admins = await brandAdminsOf(client, brandId)
  return admins.length > 0 ? admins : platformOwnersOf(client)
}

export async function alertsOfMonth(
  client: PoolClient,
  brandId: string,
  month: string,
): Promise<Array<{ kind: AlertKind; limit: string; at: string }>> {
  const { rows } = await client.query<{ kind: AlertKind; limit_key: string; at: Date }>(
    'select kind, limit_key, created_at as at from app.spend_alert where brand_id = $1 and month = $2 order by created_at, id',
    [brandId, month],
  )
  return rows.map((r) => ({ kind: r.kind, limit: r.limit_key, at: r.at.toISOString() }))
}
