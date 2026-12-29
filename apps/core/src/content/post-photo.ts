import { PayloadRejected } from '@mkt/canonical'
import { withBrand, type Pool } from '@mkt/db'
import { DEFAULT_POST_COLOURS, type PostColours, type PostPhotoChange } from '@mkt/shared'
import { AppError } from '../errors.ts'
import { photoForPicture } from '../photos/library.ts'
import { compactProvenance, storePicture } from '../photos/pictures.ts'
import { coloursOfBrand } from './plan-results.ts'
import { aspectOf, assetIdOf, assetRefOf, renderPicture } from './picture.ts'
import { channelOfPayload, variantOfPayload } from './post-checks.ts'
import { lockPost, recheck, rejectedPayload, type PostEditTarget, type PostRevision } from './post-edit.ts'
import { createVersion, type VersionDeps } from './versions.ts'

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

// Replaces the photo of a post that waits (or failed its checks) with another photo of the brand's library, as a
// new version through the same path as an edit of the words: the next payload is built here from the current one,
// so nothing but the picture changes; the code checks run again; the approval is of the new version's hash.
export async function replacePhoto(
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
          'The post changed while you were looking. Look at the new version before you change its photo.',
        )
      if (current.state !== 'awaiting_approval' && current.state !== 'check_failed')
        throw new AppError(
          409,
          'not_editable',
          'This post can no longer be changed here: it has been decided, sent or replaced.',
        )
      const photo = await photoForPicture(client, brandId, change.photoId)
      if (photo === null)
        throw new AppError(
          409,
          'photo_not_available',
          'That photo is not in your library any more. Choose another.',
        )

      const variant = variantOfPayload(current.payload, current.provenance)
      const before = record(current.provenance?.visual)
      const brand = await client.query<{ name: string }>('select name from app.brand where id = $1', [
        brandId,
      ])
      const own = await coloursOfBrand(client, brandId)
      const palette = record(before.palette) as Partial<PostColours>
      const colours: PostColours =
        typeof palette.background === 'string' &&
        typeof palette.text === 'string' &&
        typeof palette.accent === 'string'
          ? { background: palette.background, text: palette.text, accent: palette.accent }
          : before.colours === 'brand'
            ? own.colours
            : DEFAULT_POST_COLOURS
      const channel = channelOfPayload(current.payload)
      const svg = renderPicture({
        headline: variant.visual.headline,
        subline: variant.visual.subline,
        brandName: brand.rows[0]?.name ?? '',
        colours,
        channel,
        photo,
      })
      const ref = assetRefOf(svg)
      const assets = Array.isArray(current.payload.assets)
        ? (current.payload.assets as Record<string, unknown>[])
        : []
      const alt =
        photo.alt.trim() !== ''
          ? photo.alt.trim()
          : [variant.visual.headline, variant.visual.subline].filter((part) => part !== null).join('. ')
      const visualAsset = {
        asset_id: assetIdOf(ref.sha256),
        sha256: 'sha256:' + ref.sha256,
        byte_length: ref.byteLength,
        media_type: ref.mediaType,
        role: 'visual',
      }
      const payload: Record<string, unknown> = {
        ...current.payload,
        assets: assets.some((a) => a.role === 'visual')
          ? assets.map((a) => (a.role === 'visual' ? { ...a, ...visualAsset, alt } : a))
          : [...assets, { ...visualAsset, alt }],
      }
      const {
        photoWarning: _warning,
        finished: _finished,
        finishedId: _finishedId,
        video: _video,
        videoSha256: _videoSha,
        aiPhoto: _aiPhoto,
        ...kept
      } = before as { photoWarning?: unknown; finished?: unknown; finishedId?: unknown } & Record<
        string,
        unknown
      >
      void [_warning, _finished, _finishedId, _video, _videoSha, _aiPhoto]
      const provenance: Record<string, unknown> = {
        ...(await compactProvenance(client, brandId, current.provenance)),
        source: 'copywriter',
        pictureSha256: await storePicture(client, brandId, svg),
        visual: {
          ...kept,
          headline: variant.visual.headline,
          subline: variant.visual.subline,
          colours: before.colours === 'brand' ? 'brand' : 'default',
          palette: colours,
          photo: true,
          photoId: photo.id,
          photoHow: 'owner',
          photoSubject: photo.subject,
          aspect: aspectOf(channel),
        },
        edited: { fromVersionId: current.versionId, at: new Date().toISOString(), what: 'photo' },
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
          action: 'content.post_photo_replaced',
          actor: actor.userId,
          subject: created.versionId,
          brandId,
          outcome: 'success',
          detail: {
            contentItemId: itemId,
            fromVersionId: current.versionId,
            photoId: photo.id,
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
