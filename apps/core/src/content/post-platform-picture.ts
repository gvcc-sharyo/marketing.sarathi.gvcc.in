import { PayloadRejected } from '@mkt/canonical'
import { withBrand, type Pool } from '@mkt/db'
import { DEFAULT_POST_COLOURS, type PostColours, type PostPlatformPicture } from '@mkt/shared'
import { AppError } from '../errors.ts'
import { activePhotos, photoForPicture } from '../photos/library.ts'
import { compactProvenance, storePicture } from '../photos/pictures.ts'
import { coloursOfBrand } from './plan-results.ts'
import {
  aspectOf,
  assetIdOf,
  assetRefOf,
  choosePhotoFor,
  NO_PHOTO_WARNING,
  renderPicture,
  type PostPhoto,
} from './picture.ts'
import { channelOfPayload, variantOfPayload } from './post-checks.ts'
import { lockPost, recheck, rejectedPayload, type PostEditTarget, type PostRevision } from './post-edit.ts'
import { choiceFields, pictureChoice } from './visual-choice.ts'
import { createVersion, type VersionDeps } from './versions.ts'

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

// "Make this post with the platform's own picture instead" (R131): a post on the owner's finished picture gets the
// platform's own picture again, with the background and layout the owner's comment asked for (or the person chose).
// A new version through the same path as any edit: the picture is drawn by code from the fixed lists, the code
// checks run again, and the approval is of the new hash.
export async function usePlatformPicture(
  pool: Pool,
  deps: VersionDeps,
  input: PostEditTarget & { change: PostPlatformPicture },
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
      const before = record(current.provenance?.visual)
      if (before.finished !== true)
        throw new AppError(409, 'not_finished', 'This post is not made on a finished picture.')

      const variant = variantOfPayload(current.payload, current.provenance)
      const channel = channelOfPayload(current.payload)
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
      // What the person chose here, else what the owner's comment asked (kept on the version), else the defaults.
      const choice = pictureChoice(
        { background: change.background ?? null, layout: change.layout ?? null },
        before.asked,
      )
      // The photo the platform's picture is made on: the one in the library that shows the post's product.
      const facts = Array.isArray(current.provenance?.facts) ? current.provenance.facts.map(record) : []
      const chosen = choosePhotoFor(await activePhotos(client, brandId), variant, {
        factStatements: new Map(facts.map((fact) => [String(fact.id), String(fact.statement ?? '')])),
        topic: '',
      })
      const photo: PostPhoto | null = chosen ? await photoForPicture(client, brandId, chosen.id) : null
      const svg = renderPicture({
        headline: variant.visual.headline,
        subline: variant.visual.subline,
        brandName: brand.rows[0]?.name ?? '',
        colours,
        channel,
        photo,
        ...choice,
      })
      const ref = assetRefOf(svg)
      const alt =
        photo !== null && photo.alt.trim() !== ''
          ? photo.alt.trim()
          : [variant.visual.headline, variant.visual.subline].filter((part) => part !== null).join('. ')
      const assets = Array.isArray(current.payload.assets)
        ? (current.payload.assets as Record<string, unknown>[])
        : []
      const visualAsset = {
        asset_id: assetIdOf(ref.sha256),
        sha256: 'sha256:' + ref.sha256,
        byte_length: ref.byteLength,
        media_type: ref.mediaType,
        role: 'visual',
        alt,
      }
      const payload: Record<string, unknown> = {
        ...current.payload,
        assets: assets.some((a) => a.role === 'visual')
          ? assets.map((a) => (a.role === 'visual' ? { ...a, ...visualAsset } : a))
          : [...assets, visualAsset],
      }
      const {
        finished: _finished,
        finishedId: _finishedId,
        finishedKept: _finishedKept,
        asked: _asked,
        background: _background,
        layout: _layout,
        video: _video,
        videoSha256: _videoSha,
        aiPhoto: _aiPhoto,
        ...kept
      } = before
      void [_finished, _finishedId, _finishedKept, _asked, _background, _layout, _video, _videoSha, _aiPhoto]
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
          photo: photo !== null,
          ...(photo === null
            ? { photoWarning: NO_PHOTO_WARNING }
            : { photoId: photo.id, photoHow: chosen?.how ?? 'subject', photoSubject: photo.subject }),
          ...(photo === null ? {} : { aspect: aspectOf(channel) }),
          ...choiceFields(choice),
        },
        edited: { fromVersionId: current.versionId, at: new Date().toISOString(), what: 'platform_picture' },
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
          action: 'content.post_platform_picture_used',
          actor: actor.userId,
          subject: created.versionId,
          brandId,
          outcome: 'success',
          detail: {
            contentItemId: itemId,
            fromVersionId: current.versionId,
            background: choice.background,
            layout: choice.layout,
            photoId: photo?.id ?? null,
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
