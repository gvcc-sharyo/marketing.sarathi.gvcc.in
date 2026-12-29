import { PayloadRejected } from '@mkt/canonical'
import { withBrand, type Pool } from '@mkt/db'
import { renderFinishedSvg, type PostPhotoChange } from '@mkt/shared'
import { AppError } from '../errors.ts'
import { photoForPicture } from '../photos/library.ts'
import { compactProvenance, storePicture } from '../photos/pictures.ts'
import { aspectOf, assetIdOf, assetRefOf } from './picture.ts'
import { channelOfPayload, variantOfPayload } from './post-checks.ts'
import { lockPost, recheck, rejectedPayload, type PostEditTarget, type PostRevision } from './post-edit.ts'
import { createVersion, type VersionDeps } from './versions.ts'

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

// Puts a finished picture of the brand's library on a post that waits (or failed its checks), exactly as it is: the
// words are already in the picture, so the platform draws no band and no text over it. A new version through the same
// path as any edit: the payload is built here from the current one, the code checks run again (the headline check
// stands down: the owner's description of the picture is read in its place), and the approval is of the new hash.
export async function useFinishedPicture(
  pool: Pool,
  deps: VersionDeps,
  input: PostEditTarget & { change: PostPhotoChange },
): Promise<PostRevision> {
  const { brandId, itemId, actor, change } = input
  try {
    return await withBrand(pool, brandId, async (client) => {
      const current = await lockPost(client, brandId, itemId)
      if (current.versionId !== change.versionId || current.hash !== change.hash)
        throw new AppError(
          409,
          'stale_hash',
          'The post changed while you were looking. Look at the new version before you change its picture.',
        )
      if (current.state !== 'awaiting_approval' && current.state !== 'check_failed')
        throw new AppError(
          409,
          'not_editable',
          'This post can no longer be changed here: it has been decided, sent or replaced.',
        )
      const picture = await photoForPicture(client, brandId, change.photoId, { kind: 'finished' })
      if (picture === null)
        throw new AppError(
          409,
          'photo_not_available',
          'That picture is not in your library any more. Choose another.',
        )

      const variant = variantOfPayload(current.payload, current.provenance)
      const before = record(current.provenance?.visual)
      const channel = channelOfPayload(current.payload)
      const svg = renderFinishedSvg({
        mediaType: picture.mediaType,
        base64: picture.base64,
        width: picture.width,
        height: picture.height,
        orientation: picture.orientation,
        aspect: aspectOf(channel),
      })
      const ref = assetRefOf(svg)
      const assets = Array.isArray(current.payload.assets)
        ? (current.payload.assets as Record<string, unknown>[])
        : []
      const visualAsset = {
        asset_id: assetIdOf(ref.sha256),
        sha256: 'sha256:' + ref.sha256,
        byte_length: ref.byteLength,
        media_type: ref.mediaType,
        role: 'visual',
        alt: picture.alt.trim(),
      }
      const payload: Record<string, unknown> = {
        ...current.payload,
        assets: assets.some((a) => a.role === 'visual')
          ? assets.map((a) => (a.role === 'visual' ? { ...a, ...visualAsset } : a))
          : [...assets, visualAsset],
      }
      const {
        photoWarning: _warning,
        photoId: _photoId,
        photoHow: _photoHow,
        photoSubject: _photoSubject,
        video: _video,
        videoSha256: _videoSha,
        aiPhoto: _aiPhoto,
        ...kept
      } = before as Record<string, unknown>
      void [_warning, _photoId, _photoHow, _photoSubject, _video, _videoSha, _aiPhoto]
      const provenance: Record<string, unknown> = {
        ...(await compactProvenance(client, brandId, current.provenance)),
        source: 'copywriter',
        pictureSha256: await storePicture(client, brandId, svg),
        visual: {
          ...kept,
          // The words the platform wrote for the picture stay (the post's title is made of them) but are not drawn.
          headline: variant.visual.headline,
          subline: variant.visual.subline,
          photo: false,
          finished: true,
          finishedId: picture.id,
          aspect: aspectOf(channel),
        },
        edited: { fromVersionId: current.versionId, at: new Date().toISOString(), what: 'finished_picture' },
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
        failedCause: 'edit_failed_checks',
      })
      await deps.audit.record(
        {
          action: 'content.post_finished_picture_used',
          actor: actor.userId,
          subject: created.versionId,
          brandId,
          outcome: 'success',
          detail: {
            contentItemId: itemId,
            fromVersionId: current.versionId,
            photoId: picture.id,
            number: created.number,
            state: result.state,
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
