import { PayloadRejected } from '@mkt/canonical'
import { withBrand, type Pool } from '@mkt/db'
import type { PostReuse } from '@mkt/shared'
import { AppError } from '../errors.ts'
import { compactProvenance } from '../photos/pictures.ts'
import { lockPost, recheck, rejectedPayload, type PostEditTarget, type PostRevision } from './post-edit.ts'
import { createVersion, type VersionDeps } from './versions.ts'

// "Use this version again" (R135): an older version of a post becomes the next version, through the same path as any
// edit. Versions never change and the older one is not moved: a copy of its words and picture is made, the code
// checks run again on it (a fact may have moved since), and the owner's approval is of the new version's hash. The
// version it supersedes must still be waiting, exactly as for an edit; nothing here approves anything.
export async function reusePostVersion(
  pool: Pool,
  deps: VersionDeps,
  input: PostEditTarget & { change: PostReuse },
): Promise<PostRevision> {
  const { brandId, itemId, actor, change } = input
  try {
    return await withBrand(pool, brandId, async (client) => {
      const current = await lockPost(client, brandId, itemId)
      if (current.versionId !== change.versionId || current.hash !== change.hash)
        throw new AppError(
          409,
          'stale_hash',
          'The post changed while you were looking. Look at the newest version before you use an older one.',
        )
      if (current.state !== 'awaiting_approval' && current.state !== 'check_failed')
        throw new AppError(
          409,
          'not_editable',
          'This post can no longer be changed here: it has been decided, sent or replaced, or a new version is on its way.',
        )
      if (change.fromVersionId === current.versionId)
        throw new AppError(409, 'already_newest', 'That is the newest version already.')
      const older = await client.query<{
        number: number
        payload_canonical: string
        provenance: Record<string, unknown> | null
      }>(
        `select number, payload_canonical, provenance from app.content_version
          where brand_id = $1 and content_item_id = $2 and id = $3`,
        [brandId, itemId, change.fromVersionId],
      )
      const row = older.rows[0]
      if (!row) throw new AppError(404, 'not_found', 'There is nothing at this address.')
      const payload = JSON.parse(row.payload_canonical) as Record<string, unknown>
      const provenance: Record<string, unknown> = {
        ...(await compactProvenance(client, brandId, row.provenance)),
        source: 'copywriter',
        edited: {
          fromVersionId: change.fromVersionId,
          at: new Date().toISOString(),
          what: 'reuse',
          number: Number(row.number),
        },
      }
      delete provenance.finishedKept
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
          action: 'content.post_version_reused',
          actor: actor.userId,
          subject: created.versionId,
          brandId,
          outcome: 'success',
          detail: {
            contentItemId: itemId,
            fromVersionId: change.fromVersionId,
            supersededVersionId: current.versionId,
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
