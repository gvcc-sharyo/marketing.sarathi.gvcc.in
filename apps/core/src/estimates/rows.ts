import { AppError } from '../errors.ts'
import type { MakeMethod, MakeTool } from './prices.ts'

// One estimate as the database keeps it and as the dashboard reads it; shared by the estimates service and the
// picture maker.

export type EstimateState = 'waiting' | 'approved' | 'declined' | 'made'

export interface EstimateRow {
  id: string
  ideaId: string | null
  method: MakeMethod
  tool: MakeTool
  title: string
  detail: string
  amountInrMicros: string
  state: EstimateState
  createdAt: string
  decidedAt: string | null
  // Set once it is made: when, and the post it made (the version is the one made, whatever is edited later).
  madeAt: string | null
  contentItemId: string | null
  contentVersionId: string | null
  // Why making it last failed, in plain words; null when it did not fail (or was made since).
  makeError: string | null
}

export type Row = {
  id: string
  idea_id: string | null
  method: MakeMethod
  tool: MakeTool
  title: string
  detail: string
  amount_inr_micros: string
  state: EstimateState
  created_at: Date
  decided_at: Date | null
  made_at: Date | null
  content_item_id: string | null
  content_version_id: string | null
  make_error: string | null
}
export const COLUMNS =
  'id, idea_id, method, tool, title, detail, amount_inr_micros, state, created_at, decided_at, made_at, content_item_id, content_version_id, make_error'
export const estimateRowOf = (r: Row): EstimateRow => ({
  id: r.id,
  ideaId: r.idea_id,
  method: r.method,
  tool: r.tool,
  title: r.title,
  detail: r.detail,
  amountInrMicros: String(r.amount_inr_micros),
  state: r.state,
  createdAt: r.created_at.toISOString(),
  decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
  madeAt: r.made_at ? r.made_at.toISOString() : null,
  contentItemId: r.content_item_id,
  contentVersionId: r.content_version_id,
  makeError: r.make_error,
})

export const inr = (n: number | bigint): bigint => BigInt(n) * 1_000_000n
export const rupees = (micros: bigint | string) => `₹${(BigInt(micros) / 1_000_000n).toLocaleString('en-IN')}`
export const NOT_FOUND = () => new AppError(404, 'not_found', 'There is nothing at this address.')

export const gateWords = (limit: string, amount: bigint, limitInr: number | null) =>
  limit === 'overall'
    ? `This ${rupees(amount)} is above your overall limit for AI content and ads. Raise it on Spending, or say not now.`
    : `This ${rupees(amount)} is above what is left of your AI limit${
        limitInr === null ? '' : ` of ${rupees(inr(limitInr))}`
      }. Raise it on Spending, or say not now.`

export const creditWords = (amount: bigint, balanceInrMicros: bigint) =>
  `This needs ${rupees(amount)} of AI credit and ${rupees(balanceInrMicros)} is left. Top up on Spending, then try again.`
