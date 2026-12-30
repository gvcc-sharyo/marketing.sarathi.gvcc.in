import type { PoolClient } from '@mkt/db'

// The AI credit balance: what the customer has paid as AI credit, less what making things has cost, oldest credit
// first. Each purchase lasts 12 months. Worked out from the paid orders and the spend ledger, so it cannot drift from
// either.

export const TOP_UP_AMOUNTS_INR = [1000, 3000, 6000] as const
export const LOW_CREDIT_INR = 200
// What a month's AI limit is when the business chose its own pictures when ordering and topped up later.
export const STARTING_CREDIT_INR = 1000
const CREDIT_MONTHS = 12

export interface CreditMove {
  at: Date
  amountInrMicros: bigint
}

export interface Credit {
  balanceInrMicros: bigint
  // What was bought and is still within its 12 months, used or not.
  addedInrMicros: bigint
  // The next unused credit to run out, and when.
  expires: { at: Date; amountInrMicros: bigint } | null
}

const INDIA_OFFSET_MS = 330 * 60_000

// The last moment of the day in India, 12 months after it was added: "valid until 20 October" means all of that day.
const expiryOf = (at: Date): Date => {
  const india = new Date(at.getTime() + INDIA_OFFSET_MS)
  india.setUTCMonth(india.getUTCMonth() + CREDIT_MONTHS)
  india.setUTCHours(23, 59, 59, 999)
  return new Date(india.getTime() - INDIA_OFFSET_MS)
}

export function creditAt(bought: CreditMove[], used: CreditMove[], now: Date): Credit {
  const byTime = (a: CreditMove, b: CreditMove) => a.at.getTime() - b.at.getTime()
  const lots = [...bought].sort(byTime).map((l) => ({ ...l, end: expiryOf(l.at), left: l.amountInrMicros }))
  for (const use of [...used].sort(byTime)) {
    let owed = use.amountInrMicros
    for (const lot of lots) {
      if (owed === 0n) break
      // Only credit that had been bought and had not run out when the thing was made.
      if (lot.at > use.at || lot.end <= use.at) continue
      const taken = owed < lot.left ? owed : lot.left
      lot.left -= taken
      owed -= taken
    }
  }
  // Bought by then and not run out: credit added later cannot pay for anything recorded before it.
  const live = lots.filter((l) => l.at <= now && l.end > now)
  const first = live.find((l) => l.left > 0n)
  return {
    balanceInrMicros: live.reduce((sum, l) => sum + l.left, 0n),
    addedInrMicros: live.reduce((sum, l) => sum + l.amountInrMicros, 0n),
    expires: first ? { at: first.end, amountInrMicros: first.left } : null,
  }
}

async function creditBought(client: PoolClient, brandId: string): Promise<CreditMove[]> {
  const { rows } = await client.query<{ at: Date; micros: string }>(
    `select o.paid_at as at, l.amount_inr_micros::text as micros
       from app.checkout_order_line l join app.checkout_order o on o.brand_id = l.brand_id and o.id = l.order_id
      where o.brand_id = $1 and o.state = 'paid' and l.service_key = 'content'`,
    [brandId],
  )
  return rows.map((r) => ({ at: r.at, amountInrMicros: BigInt(r.micros) }))
}

export async function hasBoughtCredit(client: PoolClient, brandId: string): Promise<boolean> {
  return (await creditBought(client, brandId)).length > 0
}

export async function readCredit(client: PoolClient, brandId: string, now: Date): Promise<Credit> {
  const used = await client.query<{ at: Date; micros: string }>(
    `select at, amount_inr_micros::text as micros from app.spend_entry where brand_id = $1 and kind = 'ai'`,
    [brandId],
  )
  return creditAt(
    await creditBought(client, brandId),
    used.rows.map((r) => ({ at: r.at, amountInrMicros: BigInt(r.micros) })),
    now,
  )
}

export interface CreditView {
  balanceInrMicros: string
  addedInrMicros: string
  expires: { on: string; amountInrMicros: string } | null
  lowBelowInr: number
}

// As the screens read it; the date is the day in India.
export const creditView = (credit: Credit): CreditView => ({
  balanceInrMicros: String(credit.balanceInrMicros),
  addedInrMicros: String(credit.addedInrMicros),
  expires: credit.expires
    ? {
        on: new Date(credit.expires.at.getTime() + INDIA_OFFSET_MS).toISOString().slice(0, 10),
        amountInrMicros: String(credit.expires.amountInrMicros),
      }
    : null,
  lowBelowInr: LOW_CREDIT_INR,
})
