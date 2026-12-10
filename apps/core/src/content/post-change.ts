import type { PoolClient } from '@mkt/db'
import { clip } from '../onboarding/input-text.ts'
import { refusalInSavepoint, type ChangeHandler, type ChangeHandlers } from './change-handlers.ts'
import {
  assertCopywriterReleased,
  commentOf,
  startCopywriterWithin,
  type ContentDeps,
  type SlotToWrite,
} from './plan.ts'

// "Ask for changes" on a social post (app flow 5.6): the approver's comment closes the version (approvals/service.ts
// askForChanges) and then, here, the copywriter writes the post again with the comment and the caption it replaces.
// The result is the item's next version (plan-results.ts reuses the slot's item), which supersedes nothing: the
// closed one is already rejected.

// An owner may ask for a post to be written again this many times. Counted from the approvals of the item's
// versions (decision changes_requested): the request being handled is already one of them, so no slot counter or
// column is needed and a count can never drift from what was really asked.
export const OWNER_REWRITE_LIMIT = 3

export const REWRITE_LIMIT_REASON =
  'You have asked for changes three times. Write this one yourself or plan the week again.'
const NOT_STARTED_REASON = 'The new version could not be started just now. Plan the week again to try again.'
const CAPTION_MAX = 30000

const needsDecision = (client: PoolClient, brandId: string, slotId: string, reason: string) =>
  client.query(
    `update app.content_plan_slot set state = 'needs_decision', reason = $3 where brand_id = $1 and id = $2`,
    [brandId, slotId, reason],
  )

// The post's slot, with its job's control row first as stopping a slot takes them (slots.ts): the slot comes before the
// version's state row everywhere, so a stop and a request for changes on one post cannot wait on each other.
async function lockSlotOfItem(client: PoolClient, ctx: { brandId: string; itemId: string }): Promise<void> {
  const peek = await client.query<{ job_id: string | null }>(
    'select job_id from app.content_plan_slot where brand_id = $1 and content_item_id = $2',
    [ctx.brandId, ctx.itemId],
  )
  const jobId = peek.rows[0]?.job_id ?? null
  if (jobId !== null)
    await client.query('select 1 from app.job_control where brand_id = $1 and job_id = $2 for update', [
      ctx.brandId,
      jobId,
    ])
  await client.query(
    'select 1 from app.content_plan_slot where brand_id = $1 and content_item_id = $2 for update',
    [ctx.brandId, ctx.itemId],
  )
}

export function socialPostChangeHandler(deps: ContentDeps): ChangeHandler {
  const handler: ChangeHandler = async (client, ctx) => {
    const found = await client.query<SlotToWrite>(
      `select id, channel, day::text as day, theme, topic from app.content_plan_slot
        where brand_id = $1 and content_item_id = $2 for update`,
      [ctx.brandId, ctx.itemId],
    )
    const slot = found.rows[0]
    // A post that no plan made has nothing to start from.
    if (!slot) return null

    // Refused up front, with the owner's comment not taken: the post waits as it was until the writer is released.
    await assertCopywriterReleased(client)

    const asked = await client.query<{ n: number }>(
      `select count(*)::int as n from app.approval a
         join app.content_version v on v.brand_id = a.brand_id and v.id = a.content_version_id
        where a.brand_id = $1 and v.content_item_id = $2 and a.decision = 'changes_requested'`,
      [ctx.brandId, ctx.itemId],
    )
    if (asked.rows[0]!.n > OWNER_REWRITE_LIMIT) {
      await needsDecision(client, ctx.brandId, slot.id, REWRITE_LIMIT_REASON)
      return { notStarted: 'revision_limit' }
    }

    const closed = await client.query<{ payload_canonical: string }>(
      'select payload_canonical from app.content_version where brand_id = $1 and id = $2',
      [ctx.brandId, ctx.versionId],
    )
    const previous =
      clip(String(JSON.parse(closed.rows[0]!.payload_canonical).caption ?? ''), CAPTION_MAX) ?? '-'
    // The owner's change starts a fresh set of tries for the writers.
    await client.query(
      `update app.content_plan_slot set attempt = 0, drafts = null where brand_id = $1 and id = $2`,
      [ctx.brandId, slot.id],
    )
    const outcome = await refusalInSavepoint(client, () =>
      startCopywriterWithin(client, deps, {
        brandId: ctx.brandId,
        slot,
        actor: { kind: 'user', userId: ctx.actor.userId },
        change: { comment: commentOf(ctx.comment), previous },
      }),
    )
    if ('done' in outcome) return { runId: outcome.done.runId }
    await needsDecision(client, ctx.brandId, slot.id, NOT_STARTED_REASON)
    await deps.audit.record(
      {
        action: 'content.post_revision_not_started',
        actor: ctx.actor.userId,
        subject: ctx.versionId,
        brandId: ctx.brandId,
        outcome: 'failure',
        detail: { reason: outcome.refused.code },
      },
      client,
    )
    return { notStarted: outcome.refused.code }
  }
  handler.lockFirst = lockSlotOfItem
  return handler
}

export function registerSocialPostChangeHandler(handlers: ChangeHandlers, deps: ContentDeps): void {
  handlers.set('social_post', socialPostChangeHandler(deps))
}
