import { withBrand, type Pool } from '@mkt/db'
import type { Actor as Role } from '../access/permissions.ts'
import { approve, type ApprovalDeps } from '../approvals/service.ts'
import { AppError } from '../errors.ts'

// Approving several posts at once (Milestone 14, R48). Each post is the normal approval, against its own hash, in its
// own transaction with its own audit entry: one that fails never rolls back the rest. Only kinds the brand lists
// (BULK_KINDS at most) are tried; anything else is skipped and said so.

export interface BulkItem {
  itemId: string
  versionId: string
  hash: string
  hash_scheme: string
}
export interface BulkSkip {
  itemId: string
  code: string
  message: string
}

const MESSAGES: Record<string, string> = {
  stale_hash: 'It changed since you saw it.',
  already_decided: 'It was already decided.',
  not_awaiting_approval: 'It is not waiting for approval.',
  not_bulk: 'It has to be approved on its own.',
  forbidden: 'You cannot approve this one.',
  not_found: 'It could not be found.',
  fact_changed: 'A fact it relies on changed.',
}
const FALLBACK = 'It could not be approved with the others. Open it and approve it there.'

export async function approveBulk(
  pool: Pool,
  deps: ApprovalDeps,
  input: {
    brandId: string
    actor: { kind: 'user'; userId: string }
    role: Role
    items: BulkItem[]
  },
): Promise<{ approved: { itemId: string; approvalId: string }[]; skipped: BulkSkip[] }> {
  const { brandId, actor } = input
  const allowed = await withBrand(pool, brandId, async (client) => {
    const found = await client.query<{ bulk_kinds: string[] }>(
      'select bulk_kinds from app.approval_setting where brand_id = $1',
      [brandId],
    )
    const kinds = await client.query<{ id: string; kind: string }>(
      'select id, kind from app.content_item where brand_id = $1 and id = any($2::uuid[])',
      [brandId, input.items.map((item) => item.itemId)],
    )
    return {
      bulk: new Set(found.rows[0]?.bulk_kinds ?? []),
      kindOf: new Map(kinds.rows.map((r) => [r.id, r.kind])),
    }
  })
  const approved: { itemId: string; approvalId: string }[] = []
  const skipped: BulkSkip[] = []
  const skip = (itemId: string, code: string) =>
    skipped.push({ itemId, code, message: MESSAGES[code] ?? FALLBACK })
  for (const item of input.items) {
    const kind = allowed.kindOf.get(item.itemId)
    if (kind === undefined) {
      skip(item.itemId, 'not_found')
      continue
    }
    if (!allowed.bulk.has(kind)) {
      skip(item.itemId, 'not_bulk')
      continue
    }
    try {
      const done = await approve(pool, deps, {
        brandId,
        itemId: item.itemId,
        versionId: item.versionId,
        actor,
        role: input.role,
        hash: item.hash,
        scheme: item.hash_scheme,
      })
      approved.push({ itemId: item.itemId, approvalId: done.approvalId })
    } catch (error) {
      if (error instanceof AppError) skip(item.itemId, error.code)
      else skip(item.itemId, 'failed')
    }
  }
  await deps.audit.record({
    action: 'approval.bulk_run',
    actor: actor.userId,
    subject: brandId,
    brandId,
    outcome: 'success',
    detail: { requested: input.items.length, approved: approved.length, skipped: skipped.length },
  })
  return { approved, skipped }
}
