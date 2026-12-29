import { PayloadRejected } from '@mkt/canonical'
import { photoOrientation } from '@mkt/shared'
import { withBrand, type Pool } from '@mkt/db'
import { AppError } from '../errors.ts'
import { ALT_MAX, addUpload, checkPicture, photoWord, TITLE_MAX, type PhotoDeps } from '../photos/library.ts'
import { compactProvenance } from '../photos/pictures.ts'
import { aspectOf, assetIdOf } from './picture.ts'
import { channelOfPayload, variantOfPayload } from './post-checks.ts'
import { lockPost, recheck, rejectedPayload, type PostEditTarget, type PostRevision } from './post-edit.ts'
import { useFinishedPicture } from './post-finished.ts'
import { checkVideo, storeVideo, videoMimeOf } from './post-video.ts'
import { createVersion, type VersionDeps } from './versions.ts'

// The owner's own picture or video for a post (docs/superpowers/specs/2026-12-14-own-picture-or-video-design.md): the
// file becomes a NEW version through the same path as any edit: the words stay, the code checks run again (the
// headline check reads the owner's description of the file, as for a finished picture) and the approval is of the new
// hash. The kind of file is decided by its bytes. Nothing is sent anywhere.

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export interface OwnMediaInput extends PostEditTarget {
  bytes: Buffer
  alt: string
  fileName: string
  versionId: string
  hash: string
}
export type OwnMediaResult = PostRevision & { kind: 'picture' | 'video' }

const ALT_WORDS = (what: string) =>
  `Describe the ${what} in a sentence or two (1 to ${ALT_MAX} characters). The description is what the checks read.`

function altOf(value: string, what: string): string {
  const text = value.replace(/\s+/g, ' ').trim()
  // eslint-disable-next-line no-control-regex
  if (text === '' || text.length > ALT_MAX || /[\u0000-\u001f\u007f]/.test(text))
    throw new AppError(400, 'photo_words', ALT_WORDS(what))
  return text
}

const SHAPE = { portrait: [1080, 1350], square: [1080, 1080] } as const

// A picture whose shape is not the channel's is refused, not cropped (a few percent either way is the same shape).
function checkShape(width: number, height: number, channel: string): void {
  const aspect = aspectOf(channel)
  const [w, h] = SHAPE[aspect]
  if (Math.abs(width / height - w / h) / (w / h) <= 0.03) return
  throw new AppError(
    422,
    'wrong_shape',
    `This picture is ${width} by ${height}. ${channel || 'This'} posts are ${w} by ${h} (${aspect === 'portrait' ? 'the tall 4:5 shape' : 'square'}). Save it at that size and try again.`,
  )
}

// Before any byte is stored: the post must still be the version the owner looked at, and still wait for a decision.
async function assertEditable(pool: Pool, input: OwnMediaInput): Promise<Record<string, unknown>> {
  return withBrand(pool, input.brandId, async (client) => {
    const current = await lockPost(client, input.brandId, input.itemId)
    if (current.versionId !== input.versionId || current.hash !== input.hash)
      throw new AppError(
        409,
        'stale_hash',
        'The post changed while you were looking. Look at the new version before you change its picture.',
      )
    if (current.state !== 'awaiting_approval' && current.state !== 'check_failed')
      throw new AppError(
        409,
        'not_editable',
        'This post can no longer be changed here: it has been decided, sent or replaced. Take the approval back first if you want to change it.',
      )
    return current.payload
  })
}

export async function useOwnMedia(
  pool: Pool,
  deps: VersionDeps & PhotoDeps,
  input: OwnMediaInput,
): Promise<OwnMediaResult> {
  if (videoMimeOf(input.bytes) !== null) return useOwnVideo(pool, deps, input)
  return useOwnPicture(pool, deps, input)
}

async function useOwnPicture(
  pool: Pool,
  deps: VersionDeps & PhotoDeps,
  input: OwnMediaInput,
): Promise<OwnMediaResult> {
  const alt = altOf(input.alt, 'picture')
  let picture: ReturnType<typeof checkPicture>
  try {
    picture = checkPicture(input.bytes, 'finished')
  } catch (error) {
    // Neither a video (it was not one) nor a picture: say what is accepted, both kinds.
    if (error instanceof AppError && error.code === 'unsupported_type')
      throw new AppError(
        415,
        'unsupported_type',
        'This is not a JPEG, PNG or WebP picture, or an MP4, MOV or WebM video (or it is too small or too large to use). Save it as one of those and try again.',
      )
    throw error
  }
  const payload = await assertEditable(pool, input)
  // As it will be shown: a picture stored sideways with an EXIF turn (a phone's) is judged after the turn.
  const turned = photoOrientation(picture.bytes) >= 5
  checkShape(
    turned ? picture.height : picture.width,
    turned ? picture.width : picture.height,
    channelOfPayload(payload),
  )
  // The same picture may already be in the library (used before): use that one, never refuse it as a duplicate.
  const held = await withBrand(pool, input.brandId, async (client) => {
    const found = await client.query<{ id: string }>(
      `select id from app.brand_photo where brand_id = $1 and sha256 = $2 and kind = 'finished' and status = 'active'`,
      [input.brandId, picture.sha256],
    )
    return found.rows[0]?.id ?? null
  })
  const photoId =
    held ??
    (
      await addUpload(pool, deps, {
        kind: 'finished',
        brandId: input.brandId,
        actorId: input.actor.userId,
        bytes: input.bytes,
        title:
          input.fileName.trim() === ''
            ? 'picture'
            : photoWord(input.fileName.slice(0, TITLE_MAX), TITLE_MAX, 'title'),
        subject: '',
        alt,
      })
    ).id
  const made = await useFinishedPicture(pool, deps, {
    brandId: input.brandId,
    itemId: input.itemId,
    actor: input.actor,
    role: input.role,
    change: { versionId: input.versionId, hash: input.hash, photoId },
  })
  return { ...made, kind: 'picture' }
}

async function useOwnVideo(
  pool: Pool,
  deps: VersionDeps & PhotoDeps,
  input: OwnMediaInput,
): Promise<OwnMediaResult> {
  const { brandId, itemId, actor } = input
  const alt = altOf(input.alt, 'video')
  const video = checkVideo(input.bytes)
  try {
    return await withBrand(pool, brandId, async (client) => {
      const current = await lockPost(client, brandId, itemId)
      if (current.versionId !== input.versionId || current.hash !== input.hash)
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
      const variant = variantOfPayload(current.payload, current.provenance)
      const before = record(current.provenance?.visual)
      const channel = channelOfPayload(current.payload)
      const sha = await storeVideo(client, brandId, input.bytes, video.mime, video.sha256)
      const visualAsset = {
        asset_id: assetIdOf(sha),
        sha256: 'sha256:' + sha,
        byte_length: input.bytes.length,
        media_type: video.mime,
        role: 'visual',
        alt,
      }
      const assets = Array.isArray(current.payload.assets)
        ? (current.payload.assets as Record<string, unknown>[])
        : []
      const payload: Record<string, unknown> = {
        ...current.payload,
        assets: assets.some((a) => a.role === 'visual')
          ? assets.map((a) => (a.role === 'visual' ? { ...a, ...visualAsset } : a))
          : [...assets, visualAsset],
      }
      const {
        photoWarning: _w,
        photoId: _p,
        photoHow: _h,
        photoSubject: _s,
        finishedId: _f,
        finishedKept: _k,
        asked: _a,
        aiPhoto: _ai,
        ...kept
      } = before as Record<string, unknown>
      void [_w, _p, _h, _s, _f, _k, _a, _ai]
      const { pictureSha256: _gone, ...rest } = await compactProvenance(client, brandId, current.provenance)
      void _gone
      const provenance: Record<string, unknown> = {
        ...rest,
        source: 'copywriter',
        visual: {
          ...kept,
          headline: variant.visual.headline,
          subline: variant.visual.subline,
          photo: false,
          finished: true,
          video: true,
          videoSha256: sha,
          aspect: aspectOf(channel),
        },
        edited: { fromVersionId: current.versionId, at: new Date().toISOString(), what: 'own_video' },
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
          action: 'content.post_own_video_used',
          actor: actor.userId,
          subject: created.versionId,
          brandId,
          outcome: 'success',
          detail: {
            contentItemId: itemId,
            fromVersionId: current.versionId,
            sha256: sha,
            mediaType: video.mime,
            byteLength: input.bytes.length,
            number: created.number,
            state: result.state,
          },
        },
        client,
      )
      return { versionId: created.versionId, number: created.number, ...result, kind: 'video' as const }
    })
  } catch (error) {
    if (error instanceof PayloadRejected) throw rejectedPayload(error)
    throw error
  }
}
