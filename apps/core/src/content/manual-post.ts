import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { shareBrandRow } from '../approvals/requests.ts'
import { lockForDecision, type DecisionTarget } from '../approvals/service.ts'
import { AppError } from '../errors.ts'
import { moveState, type VersionDeps } from './versions.ts'

// "Mark as posted" (docs/plans/2026-12-13-manual-posting.md, R167 to R175): the owner has posted an approved post by
// hand and says so. The version moves approved -> published (the existing state; R167) and the record of when and
// where is kept in app.manual_post. Nothing about the version, its hash or its approval changes. Lock order as every
// decision: the brand row (shared), the item, the version's state row; the record and the audit entries follow in the
// same transaction.

export interface MarkInput {
  target: DecisionTarget
  hash: string
  scheme: string
  postedAt: Date | null
  link: string | null
  now: Date
}

export interface PostedReply {
  versionId: string
  state: 'published' | 'approved'
  postedAt: string | null
  link: string | null
}

const FUTURE_SLACK_MS = 60_000

// The item row first, as an edit and an undo take it (the record points at the item, so it would otherwise wait
// for an edit that waits for the version), then the decision's own locks.
async function lockPost(client: PoolClient, target: DecisionTarget) {
  await shareBrandRow(client, target.brandId)
  const item = await client.query<{ kind: string }>(
    'select kind from app.content_item where brand_id = $1 and id = $2 for update',
    [target.brandId, target.itemId],
  )
  if (!item.rows[0]) throw new AppError(404, 'not_found', 'There is nothing at this address.')
  if (item.rows[0].kind !== 'social_post')
    throw new AppError(400, 'not_a_post', 'Only a social post can be marked as posted.')
  return lockForDecision(client, target)
}

export async function markPosted(pool: Pool, deps: VersionDeps, input: MarkInput): Promise<PostedReply> {
  const { target } = input
  return withBrand(pool, target.brandId, async (client) => {
    const locked = await lockPost(client, target)
    if (locked.state === 'published')
      throw new AppError(409, 'already_posted', 'This post is already marked as posted.')
    if (locked.state !== 'approved')
      throw new AppError(409, 'not_approved', 'Only an approved post can be marked as posted.')
    const current = await client.query<{ current_version_id: string | null }>(
      'select current_version_id from app.content_item where brand_id = $1 and id = $2',
      [target.brandId, target.itemId],
    )
    if (
      current.rows[0]?.current_version_id !== target.versionId ||
      locked.hash !== input.hash ||
      locked.hashScheme !== input.scheme
    )
      throw new AppError(
        409,
        'stale_hash',
        'The post changed since it was shown. Look at the new version before you mark it.',
      )
    const at = input.postedAt ?? input.now
    if (at.getTime() > input.now.getTime() + FUTURE_SLACK_MS)
      throw new AppError(400, 'posted_in_future', 'The time you posted it cannot be in the future.')
    const approved = await client.query<{ at: Date }>(
      `select max(a.decided_at) as at from app.approval a
        where a.brand_id = $1 and a.content_version_id = $2 and a.decision = 'approved'
          and not exists (select 1 from app.approval_invalidation i where i.brand_id = a.brand_id and i.approval_id = a.id)`,
      [target.brandId, target.versionId],
    )
    const approvedAt = approved.rows[0]?.at ?? null
    if (approvedAt !== null && at.getTime() < approvedAt.getTime() - FUTURE_SLACK_MS)
      throw new AppError(
        400,
        'posted_before_approval',
        'You cannot have posted it before it was approved. Check the date and time.',
      )
    await client.query(
      `insert into app.manual_post (brand_id, content_item_id, content_version_id, posted_at, post_link, recorded_by)
       values ($1, $2, $3, $4, $5, $6)`,
      [target.brandId, target.itemId, target.versionId, at, input.link, target.actor.userId],
    )
    await moveState(client, deps, target.versionId, 'published', target.actor, 'posted_by_hand')
    await deps.audit.record(
      {
        action: 'content.marked_posted',
        actor: target.actor.userId,
        subject: target.versionId,
        brandId: target.brandId,
        outcome: 'success',
        detail: { contentItemId: target.itemId, postedAt: at.toISOString(), link: input.link },
      },
      client,
    )
    return { versionId: target.versionId, state: 'published', postedAt: at.toISOString(), link: input.link }
  })
}

export async function unmarkPosted(
  pool: Pool,
  deps: VersionDeps,
  input: { target: DecisionTarget; now: Date },
): Promise<PostedReply> {
  const { target } = input
  return withBrand(pool, target.brandId, async (client) => {
    const locked = await lockPost(client, target)
    if (locked.state !== 'published')
      throw new AppError(409, 'not_posted', 'This post is not marked as posted.')
    const live = await client.query<{ id: string; posted_at: Date }>(
      `select id, posted_at from app.manual_post
        where brand_id = $1 and content_version_id = $2 and undone_at is null for update`,
      [target.brandId, target.versionId],
    )
    const record = live.rows[0]
    if (!record)
      throw new AppError(
        409,
        'not_posted',
        'This post was not marked as posted by hand, so it stays as it is.',
      )
    await client.query(
      'update app.manual_post set undone_at = $3, undone_by = $4 where brand_id = $1 and id = $2',
      [target.brandId, record.id, input.now, target.actor.userId],
    )
    await moveState(client, deps, target.versionId, 'approved', target.actor, 'not_posted')
    await deps.audit.record(
      {
        action: 'content.unmarked_posted',
        actor: target.actor.userId,
        subject: target.versionId,
        brandId: target.brandId,
        outcome: 'success',
        detail: { contentItemId: target.itemId, postedAt: record.posted_at.toISOString() },
      },
      client,
    )
    return { versionId: target.versionId, state: 'approved', postedAt: null, link: null }
  })
}

// The live record of each posted version of an item, for the item read.
export async function manualPostsOf(
  client: PoolClient,
  brandId: string,
  itemId: string,
): Promise<Map<string, { postedAt: string; link: string | null; recordedBy: string }>> {
  const found = await client.query<{
    content_version_id: string
    posted_at: Date
    post_link: string | null
    recorded_by: string
  }>(
    `select content_version_id, posted_at, post_link, recorded_by from app.manual_post
      where brand_id = $1 and content_item_id = $2 and undone_at is null`,
    [brandId, itemId],
  )
  return new Map(
    found.rows.map((r) => [
      r.content_version_id,
      { postedAt: r.posted_at.toISOString(), link: r.post_link, recordedBy: r.recorded_by },
    ]),
  )
}
