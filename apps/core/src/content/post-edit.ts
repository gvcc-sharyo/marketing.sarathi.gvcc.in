import { PayloadRejected } from '@mkt/canonical'
import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import type { Actor as Role } from '../access/permissions.ts'
import { lockForDecision } from '../approvals/service.ts'
import { shareBrandRow } from '../approvals/requests.ts'
import { AppError } from '../errors.ts'
import { compactProvenance } from '../photos/pictures.ts'
import { staleCitation } from './invalidate.ts'
import { checkContext } from './plan-results.ts'
import { channelOfPayload, checkedVariantOf, failedChecks, postChecks } from './post-checks.ts'
import type { VersionState } from './states.ts'
import { createVersion, moveState, type VersionDeps } from './versions.ts'
import type { PostEdit } from '@mkt/shared'

// Editing a post, and taking an approval back (Milestone 14). Versions never change: an edit and an undo each make
// the next version of the item, which supersedes the one on screen and goes through the same four code checks as a
// post the writers made. Lock order: the brand row (shared), the item row, the version's state row, then the
// approval request and the audit chain (the same as a result that makes a post: approvals/requests.ts).

export interface PostEditTarget {
  brandId: string
  itemId: string
  actor: { kind: 'user'; userId: string }
  // The person's role in this brand (the route checked approve_content already).
  role: Role
}

export interface PostRevision {
  versionId: string
  number: number
  // Where the new version stands: waiting for approval when every check passed, otherwise check_failed.
  state: 'awaiting_approval' | 'check_failed'
  // The plain reasons of the checks that failed; empty when all passed.
  failed: string[]
}

const notFound = () => new AppError(404, 'not_found', 'There is nothing at this address.')
const UNDO_POSTED =
  'This post is marked as posted. Press "Not posted after all" first, then take the approval back.'
const UNDO_TOO_LATE = 'This post has already been sent or scheduled and can no longer be taken back.'

export interface Current {
  versionId: string
  hash: string
  number: number
  state: VersionState
  payload: Record<string, unknown>
  provenance: Record<string, unknown> | null
}

// The item's lock, then its current version's state row, both FOR UPDATE; a post only (any other kind is a 400).
export async function lockPost(client: PoolClient, brandId: string, itemId: string): Promise<Current> {
  await shareBrandRow(client, brandId)
  const item = await client.query<{ kind: string; current_version_id: string | null }>(
    'select kind, current_version_id from app.content_item where brand_id = $1 and id = $2 for update',
    [brandId, itemId],
  )
  const row = item.rows[0]
  if (!row) throw notFound()
  if (row.kind !== 'social_post')
    throw new AppError(400, 'not_a_post', 'This can only be done to a social post.')
  return currentOf(client, brandId, row.current_version_id)
}

async function currentOf(client: PoolClient, brandId: string, versionId: string | null): Promise<Current> {
  if (versionId === null) throw new AppError(409, 'not_editable', 'This post has no version yet.')
  const found = await client.query<{
    number: number
    hash: string
    state: VersionState
    payload_canonical: string
    provenance: Record<string, unknown> | null
  }>(
    `select v.number, v.hash, s.state, v.payload_canonical, v.provenance
       from app.content_version v join app.content_version_state s on s.content_version_id = v.id
      where v.brand_id = $1 and v.id = $2 for update of s`,
    [brandId, versionId],
  )
  const row = found.rows[0]
  if (!row) throw notFound()
  return {
    versionId,
    hash: row.hash,
    number: Number(row.number),
    state: row.state,
    payload: JSON.parse(row.payload_canonical) as Record<string, unknown>,
    provenance: row.provenance,
  }
}

// The code checks on a version just made (draft): its state moves in_checks, the four results are kept, and it
// waits for approval when all passed, or is check_failed with its reasons. Run for an edit and for an undo.
export async function recheck(
  client: PoolClient,
  deps: VersionDeps,
  input: {
    brandId: string
    versionId: string
    payload: Record<string, unknown>
    provenance: Record<string, unknown> | null
    actor: PostEditTarget['actor']
    failedCause: string
  },
): Promise<{ state: PostRevision['state']; failed: string[] }> {
  const { brandId, versionId } = input
  await moveState(client, deps, versionId, 'in_checks', input.actor)
  const variant = checkedVariantOf(input.payload, input.provenance)
  const context = await checkContext(client, brandId, channelOfPayload(input.payload), variant.factIds)
  // A fact whose wording moved since the post was made is no longer current, even where its id is still in force.
  const moved = await staleCitation(client, brandId, versionId)
  const checks = postChecks(variant, context).map((check) =>
    check.name === 'facts_current' && check.passed && moved !== null
      ? { ...check, passed: false, reason: 'A fact it cites changed since the post was written.' }
      : check,
  )
  for (const check of checks)
    await client.query(
      `insert into app.check_result (brand_id, content_version_id, check_name, kind, passed, detail)
       values ($1, $2, $3, 'blocking', $4, $5::jsonb)`,
      [brandId, versionId, check.name, check.passed, JSON.stringify({ reason: check.reason })],
    )
  const failed = failedChecks(checks).map((check) => check.reason ?? check.name)
  if (failed.length === 0) {
    await moveState(client, deps, versionId, 'awaiting_approval', input.actor, 'checks_passed')
    return { state: 'awaiting_approval', failed }
  }
  await moveState(client, deps, versionId, 'check_failed', input.actor, input.failedCause)
  return { state: 'check_failed', failed }
}

export const rejectedPayload = (error: PayloadRejected) =>
  new AppError(400, 'payload_rejected', 'The text cannot be stored.', {
    path: error.path,
    message: error.message,
  })

// Edits the three texts of a post that waits for approval (or failed its checks). The next payload is built here from
// the current one: the picture, headline and cited facts cannot change. The code checks run again before the version
// can wait for approval; the owner's approval is then of the new version's hash.
export async function editPost(
  pool: Pool,
  deps: VersionDeps,
  input: PostEditTarget & { edit: PostEdit },
): Promise<PostRevision> {
  const { brandId, itemId, actor, edit } = input
  try {
    return await withBrand(pool, brandId, async (client) => {
      const current = await lockPost(client, brandId, itemId)
      // The edit is of the version the person saw: another edit, an undo or a rewrite since makes it stale.
      if (current.versionId !== edit.versionId || current.hash !== edit.hash)
        throw new AppError(
          409,
          'stale_hash',
          'The post changed while you were editing. Look at the new version before you edit it.',
        )
      if (current.state !== 'awaiting_approval' && current.state !== 'check_failed')
        throw new AppError(
          409,
          'not_editable',
          'This post can no longer be edited here: it has been decided, sent or replaced.',
        )
      // createVersion sets the schema, the brand and the item itself.
      const payload: Record<string, unknown> = {
        ...current.payload,
        caption: edit.caption,
        call_to_action: edit.callToAction,
        body: [{ type: 'paragraph', text: edit.caption }],
      }
      if (edit.hashtags.length === 0) delete payload.hashtags
      else payload.hashtags = edit.hashtags
      // The writers' scores and reasons are about the text they wrote, so they are not carried over.
      const provenance: Record<string, unknown> = await compactProvenance(client, brandId, current.provenance)
      delete provenance.scores
      delete provenance.reason
      Object.assign(provenance, {
        source: 'copywriter',
        edited: { fromVersionId: current.versionId, at: new Date().toISOString() },
      })
      const created = await createVersion(client, deps, {
        brandId,
        contentItemId: itemId,
        payload,
        createdBy: actor,
        provenance,
      })
      const result = await recheck(client, deps, {
        brandId,
        versionId: created.versionId,
        payload,
        provenance,
        actor,
        failedCause: 'edit_failed_checks',
      })
      await deps.audit.record(
        {
          action: 'content.post_edited',
          actor: actor.userId,
          subject: created.versionId,
          brandId,
          outcome: 'success',
          detail: {
            contentItemId: itemId,
            fromVersionId: current.versionId,
            number: created.number,
            state: result.state,
            failedChecks: result.failed.length,
          },
        },
        client,
      )
      return { versionId: created.versionId, number: created.number, ...result }
    })
  } catch (error) {
    if (error instanceof PayloadRejected) throw rejectedPayload(error)
    throw error
  }
}

// Takes an approval back while nothing has been sent (the version is still `approved`): the approval is cancelled
// (approval_invalidation, reason `undone`; the approval row stays as history), and the same text becomes the next
// version, which supersedes the approved one and is checked again. Ruling R38: a new version, not a state move
// (the state table has no approved -> awaiting_approval, and a version has one request for ever).
export async function undoApproval(
  pool: Pool,
  deps: VersionDeps,
  input: PostEditTarget & { versionId: string },
): Promise<PostRevision> {
  const { brandId, itemId, actor } = input
  return withBrand(pool, brandId, async (client) => {
    // The item row first, as an edit does; then the decision's own locks (brand row shared, the version's state).
    await shareBrandRow(client, brandId)
    const item = await client.query<{ kind: string }>(
      'select kind from app.content_item where brand_id = $1 and id = $2 for update',
      [brandId, itemId],
    )
    if (!item.rows[0]) throw notFound()
    if (item.rows[0].kind !== 'social_post')
      throw new AppError(400, 'not_a_post', 'Only a social post can be taken back here.')
    await lockForDecision(client, { brandId, itemId, versionId: input.versionId, actor, role: input.role })
    const shown = await currentOf(client, brandId, input.versionId)
    if (shown.state !== 'approved')
      throw new AppError(
        409,
        'cannot_undo',
        shown.state === 'published'
          ? UNDO_POSTED
          : ['scheduled', 'publish_unknown', 'withdrawn'].includes(shown.state)
            ? UNDO_TOO_LATE
            : 'This post is not approved, so there is nothing to take back.',
      )
    const cancelled = await client.query(
      `insert into app.approval_invalidation (brand_id, approval_id, reason)
       select brand_id, id, 'undone' from app.approval
        where brand_id = $1 and content_version_id = $2 and decision = 'approved'`,
      [brandId, input.versionId],
    )
    if ((cancelled.rowCount ?? 0) === 0)
      throw new AppError(409, 'cannot_undo', 'There is no approval to take back.')
    const payload = shown.payload
    const provenance = {
      ...(await compactProvenance(client, brandId, shown.provenance)),
      source: 'copywriter',
      undoneFrom: input.versionId,
    }
    const created = await createVersion(client, deps, {
      brandId,
      contentItemId: itemId,
      payload,
      createdBy: actor,
      provenance,
    })
    const result = await recheck(client, deps, {
      brandId,
      versionId: created.versionId,
      payload,
      provenance,
      actor,
      failedCause: 'undo_failed_checks',
    })
    await deps.audit.record(
      {
        action: 'approval.undone',
        actor: actor.userId,
        subject: created.versionId,
        brandId,
        outcome: 'success',
        detail: {
          contentItemId: itemId,
          undoneVersionId: input.versionId,
          number: created.number,
          state: result.state,
        },
      },
      client,
    )
    return { versionId: created.versionId, number: created.number, ...result }
  })
}
