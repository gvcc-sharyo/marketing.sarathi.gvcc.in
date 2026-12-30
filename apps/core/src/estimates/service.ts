import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { parseTrendResult } from '@mkt/shared'
import { AppError } from '../errors.ts'
import type { JobsDeps } from '../jobs/service.ts'
import { monthBounds, spendGate } from '../spending/ledger.ts'
import { readCredit } from '../spending/credit.ts'
import { limitsFor, usedIn } from '../spending/limits.ts'
import { makePicture } from './make-picture.ts'
import { TOOL_OF, makeOptionsOf, type MakeMethod } from './prices.ts'
import {
  COLUMNS,
  NOT_FOUND,
  creditWords,
  estimateRowOf,
  gateWords,
  inr,
  type EstimateRow,
  type Row,
} from './rows.ts'

export type { EstimateRow } from './rows.ts'

// Estimates: what making a script costs, put to the customer before anything is made, and suggestions to move ad
// money between platforms. A person who may approve budgets decides each one. Nothing is charged on a yes: an
// approved estimate is charged to the ledger (recordSpend) by whatever makes the work. A picture post is made at once
// by the picture maker (make-picture.ts); anything else stays "approved, waiting to be made" until its maker exists.
type Deps = Pick<JobsDeps, 'audit' | 'now'>

// The latest estimate for one idea, if there is one (the Ideas screen shows its state under "Make it").
export async function latestForIdea(
  client: PoolClient,
  brandId: string,
  ideaId: string,
): Promise<EstimateRow | null> {
  const found = await client.query<Row>(
    `select ${COLUMNS} from app.estimate where brand_id = $1 and idea_id = $2 order by created_at desc limit 1`,
    [brandId, ideaId],
  )
  return found.rows[0] ? estimateRowOf(found.rows[0]) : null
}

// Which way an estimate is made; null when there is none at this address.
export async function methodOf(pool: Pool, brandId: string, estimateId: string): Promise<MakeMethod | null> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<{ method: MakeMethod }>(
      'select method from app.estimate where brand_id = $1 and id = $2',
      [brandId, estimateId],
    )
    return found.rows[0]?.method ?? null
  })
}

// "Make it": the price of one way of making a ready script, waiting for a yes in Approvals.
export async function requestEstimate(
  pool: Pool,
  deps: Deps,
  brandId: string,
  actor: { userId: string },
  ideaId: string,
  method: MakeMethod,
  aiPhotos = false,
): Promise<{ estimateId: string }> {
  return withBrand(pool, brandId, async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`estimate:${brandId}`])
    const idea = await client.query<{ state: string; result: unknown; request: string }>(
      'select state, result, request from app.idea where brand_id = $1 and id = $2',
      [brandId, ideaId],
    )
    const found = idea.rows[0]
    if (!found) throw NOT_FOUND()
    const result = found.state === 'ready' ? parseTrendResult(found.result) : null
    const option = makeOptionsOf(result, aiPhotos).find((o) => o.method === method)
    if (!result || !option || option.priceInr === null || !('title' in result)) {
      throw new AppError(
        409,
        'cannot_make',
        'This cannot be made that way. Pick one of the ways shown with a price.',
      )
    }
    const limits = await limitsFor(client, brandId)
    if (!limits?.ai) {
      throw new AppError(
        409,
        'ai_not_bought',
        'Your order uses your own pictures and videos, so AI making is not part of it. Add AI content from Order a service.',
      )
    }
    const waiting = await client.query(
      `select 1 from app.estimate where brand_id = $1 and idea_id = $2 and state = 'waiting' limit 1`,
      [brandId, ideaId],
    )
    if (waiting.rows.length > 0) {
      throw new AppError(
        409,
        'estimate_waiting',
        'The price for this is already waiting for your yes in Approvals.',
      )
    }
    const inserted = await client.query<{ id: string }>(
      `insert into app.estimate (brand_id, idea_id, method, tool, title, detail, amount_inr_micros, asked_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [
        brandId,
        ideaId,
        method,
        TOOL_OF[method],
        `${option.title}: ${result.title}`.slice(0, 200),
        option.text.slice(0, 500),
        inr(option.priceInr),
        actor.userId,
      ],
    )
    const estimateId = inserted.rows[0]!.id
    await deps.audit.record(
      {
        action: 'estimate.asked',
        actor: actor.userId,
        brandId,
        subject: estimateId,
        outcome: 'success',
        detail: { method, amountInr: option.priceInr },
      },
      client,
    )
    return { estimateId }
  })
}

export interface EstimatesReply {
  // The AI limit in force, what is left of it this month and the credit balance, in rupee micros; null when no AI
  // content was bought.
  credit: { limitInr: number; leftInrMicros: string; balanceInrMicros: string } | null
  items: EstimateRow[]
}

export async function listEstimates(pool: Pool, brandId: string, now: Date): Promise<EstimatesReply> {
  return withBrand(pool, brandId, async (client) => {
    const rows = await client.query<Row>(
      `select ${COLUMNS} from app.estimate where brand_id = $1
        order by (state = 'waiting') desc, created_at desc limit 100`,
      [brandId],
    )
    const limits = await limitsFor(client, brandId)
    const { from, to } = monthBounds(now)
    const used = await usedIn(client, brandId, from, to)
    const left = limits?.ai ? inr(limits.ai.limitInr) - used.aiInrMicros : null
    const balance = limits?.ai ? (await readCredit(client, brandId, now)).balanceInrMicros : 0n
    return {
      credit: limits?.ai
        ? {
            limitInr: limits.ai.limitInr,
            leftInrMicros: String(left! < 0n ? 0n : left),
            balanceInrMicros: String(balance),
          }
        : null,
      items: rows.rows.map(estimateRowOf),
    }
  })
}

export async function decideEstimate(
  pool: Pool,
  deps: Deps,
  brandId: string,
  actor: { userId: string },
  estimateId: string,
  decision: 'approve' | 'decline',
): Promise<EstimateRow> {
  const decided = await withBrand(pool, brandId, async (client) => {
    const found = await client.query<Row>(
      `select ${COLUMNS} from app.estimate where brand_id = $1 and id = $2 for update`,
      [brandId, estimateId],
    )
    const row = found.rows[0]
    if (!row) throw NOT_FOUND()
    if (row.state !== 'waiting') {
      throw new AppError(409, 'already_decided', 'This was already decided. Reload to see where it stands.')
    }
    const now = deps.now()
    if (decision === 'approve') {
      const amount = BigInt(row.amount_inr_micros)
      const gate = await spendGate(
        client,
        brandId,
        { kind: 'ai', source: row.tool, amountInrMicros: amount },
        now,
      )
      if (!gate.ok && gate.reason === 'no_credit') {
        throw new AppError(409, 'no_credit', creditWords(amount, gate.balanceInrMicros))
      }
      if (!gate.ok) {
        const limits = await limitsFor(client, brandId)
        throw new AppError(
          409,
          gate.reason === 'not_bought' ? 'ai_not_bought' : 'over_limit',
          gate.reason === 'not_bought'
            ? 'Your order uses your own pictures and videos, so AI making is not part of it.'
            : gateWords(gate.limit, amount, limits?.ai?.limitInr ?? null),
        )
      }
    }
    const state = decision === 'approve' ? 'approved' : 'declined'
    const updated = await client.query<Row>(
      `update app.estimate set state = $3, decided_by = $4, decided_at = $5
        where brand_id = $1 and id = $2 returning ${COLUMNS}`,
      [brandId, estimateId, state, actor.userId, now],
    )
    await deps.audit.record(
      {
        action: decision === 'approve' ? 'estimate.approved' : 'estimate.declined',
        actor: actor.userId,
        brandId,
        subject: estimateId,
        outcome: 'success',
        detail: { amountInrMicros: String(row.amount_inr_micros), tool: row.tool },
      },
      client,
    )
    const idea =
      row.idea_id === null
        ? null
        : await client.query<{ kind: string }>('select kind from app.idea where brand_id = $1 and id = $2', [
            brandId,
            row.idea_id,
          ])
    return {
      row: estimateRowOf(updated.rows[0]!),
      picture: state === 'approved' && row.method === 'canva' && idea?.rows[0]?.kind === 'picture_post',
    }
  })
  // A picture is made at once, in its own transaction: the yes stays given whether or not making works (a failure is
  // kept on the estimate with a Try again).
  return decided.picture ? makePicture(pool, deps, brandId, actor, estimateId) : decided.row
}

// ---- Suggestions to move ad money between platforms. ----

export interface CapSuggestionRow {
  id: string
  fromPlatform: string
  toPlatform: string
  amountInr: number
  reason: string
  state: 'waiting' | 'approved' | 'declined'
  createdAt: string
  decidedAt: string | null
}
type SRow = {
  id: string
  from_platform: string
  to_platform: string
  amount_inr: number
  reason: string
  state: 'waiting' | 'approved' | 'declined'
  created_at: Date
  decided_at: Date | null
}
const SCOLUMNS = 'id, from_platform, to_platform, amount_inr, reason, state, created_at, decided_at'
const suggestionOf = (r: SRow): CapSuggestionRow => ({
  id: r.id,
  fromPlatform: r.from_platform,
  toPlatform: r.to_platform,
  amountInr: r.amount_inr,
  reason: r.reason,
  state: r.state,
  createdAt: r.created_at.toISOString(),
  decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
})

// Written by whatever reads how the ads are doing (no route: a customer never writes one). Both platforms must be
// ones the business bought ads on.
export async function createCapSuggestion(
  pool: Pool,
  deps: Deps,
  brandId: string,
  input: { fromPlatform: string; toPlatform: string; amountInr: number; reason: string },
): Promise<{ suggestionId: string }> {
  return withBrand(pool, brandId, async (client) => {
    const limits = await limitsFor(client, brandId)
    const paid = new Set((limits?.ads ?? []).map((a) => a.platform))
    if (!paid.has(input.fromPlatform) || !paid.has(input.toPlatform)) {
      throw new AppError(409, 'not_bought', 'Both platforms must have paid ads in the order.')
    }
    const inserted = await client.query<{ id: string }>(
      `insert into app.cap_suggestion (brand_id, from_platform, to_platform, amount_inr, reason)
       values ($1, $2, $3, $4, $5) returning id`,
      [brandId, input.fromPlatform, input.toPlatform, input.amountInr, input.reason],
    )
    const suggestionId = inserted.rows[0]!.id
    await deps.audit.record(
      {
        action: 'cap_suggestion.made',
        actor: null,
        brandId,
        subject: suggestionId,
        outcome: 'success',
        detail: { from: input.fromPlatform, to: input.toPlatform, amountInr: input.amountInr },
      },
      client,
    )
    return { suggestionId }
  })
}

export async function listCapSuggestions(pool: Pool, brandId: string): Promise<CapSuggestionRow[]> {
  return withBrand(pool, brandId, async (client) => {
    const rows = await client.query<SRow>(
      `select ${SCOLUMNS} from app.cap_suggestion where brand_id = $1
        order by (state = 'waiting') desc, created_at desc limit 50`,
      [brandId],
    )
    return rows.rows.map(suggestionOf)
  })
}

export async function decideCapSuggestion(
  pool: Pool,
  deps: Deps,
  brandId: string,
  actor: { userId: string },
  suggestionId: string,
  decision: 'approve' | 'decline',
): Promise<CapSuggestionRow> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<SRow>(
      `select ${SCOLUMNS} from app.cap_suggestion where brand_id = $1 and id = $2 for update`,
      [brandId, suggestionId],
    )
    const row = found.rows[0]
    if (!row) throw NOT_FOUND()
    if (row.state !== 'waiting') {
      throw new AppError(409, 'already_decided', 'This was already decided. Reload to see where it stands.')
    }
    const now = deps.now()
    if (decision === 'approve') {
      const limits = await limitsFor(client, brandId)
      const from = limits?.ads.find((a) => a.platform === row.from_platform)
      const to = limits?.ads.find((a) => a.platform === row.to_platform)
      if (!from || !to) {
        throw new AppError(
          409,
          'not_bought',
          'One of the two platforms no longer has paid ads in your order.',
        )
      }
      const { from: start, to: end } = monthBounds(now)
      const used = await usedIn(client, brandId, start, end)
      const spent = used.adsInrMicros.get(row.from_platform) ?? 0n
      const newFrom = from.limitInr - row.amount_inr
      if (newFrom < 0 || inr(newFrom) < spent) {
        throw new AppError(
          409,
          'cap_too_low',
          `${row.from_platform} has already spent more than the cap would be after the move. Say not now.`,
        )
      }
      for (const [platform, cap] of [
        [row.from_platform, newFrom],
        [row.to_platform, to.limitInr + row.amount_inr],
      ] as const) {
        await client.query(
          `insert into app.ad_cap (brand_id, platform, monthly_cap_inr, set_by) values ($1, $2, $3, $4)
           on conflict (brand_id, platform) do update set monthly_cap_inr = excluded.monthly_cap_inr,
             set_by = excluded.set_by, updated_at = now()`,
          [brandId, platform, cap, actor.userId],
        )
      }
    }
    const updated = await client.query<SRow>(
      `update app.cap_suggestion set state = $3, decided_by = $4, decided_at = $5
        where brand_id = $1 and id = $2 returning ${SCOLUMNS}`,
      [brandId, suggestionId, decision === 'approve' ? 'approved' : 'declined', actor.userId, now],
    )
    await deps.audit.record(
      {
        action: decision === 'approve' ? 'cap_suggestion.approved' : 'cap_suggestion.declined',
        actor: actor.userId,
        brandId,
        subject: suggestionId,
        outcome: 'success',
        detail: { from: row.from_platform, to: row.to_platform, amountInr: row.amount_inr },
      },
      client,
    )
    return suggestionOf(updated.rows[0]!)
  })
}
