import {
  choosePhoto,
  renderDesignedSvg,
  renderPostSvg,
  type PhotoMime,
  type PostBackground,
  type PostColours,
  type PostLayout,
  type VisualAssetRef,
} from '@mkt/shared'
import { createHash } from 'node:crypto'

// The picture of a post: made by code from the headline, the brand's colours and, when the library has a photo of
// the product the post is about, that photo. Nothing is fetched and no model draws anything.

export const NO_PHOTO_WARNING =
  'No photo yet. This post uses a text picture because no photo in your library shows its product. Add one on the Photos screen, or use Replace the photo.'

// Instagram shows 4:5; the others stay square.
export const aspectOf = (channel: string): 'square' | 'portrait' =>
  channel.trim().toLowerCase() === 'instagram' ? 'portrait' : 'square'

// The asset id of a picture is made from its content: the same picture always has the same id.
export function assetIdOf(sha256: string): string {
  const hex = sha256.slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export function assetRefOf(svg: string): VisualAssetRef {
  const sha256 = createHash('sha256').update(svg).digest('hex')
  return {
    assetId: assetIdOf(sha256),
    sha256,
    byteLength: Buffer.byteLength(svg),
    mediaType: 'image/svg+xml',
  }
}

export interface PostPhoto {
  id: string
  subject: string
  alt: string
  mediaType: PhotoMime
  base64: string
  width: number
  height: number
  orientation: number
  // A cut-out: the picture shows it whole on the chosen background (never cropped).
  hasAlpha?: boolean
}

export interface ChosenPhoto {
  id: string
  how: 'model' | 'subject'
}

// Which library photo a variant is about: the product its own words name, the model's suggestion honoured only
// when that photo's product is named too. The text searched is the cited facts, the slot's topic and the picture words.
export function choosePhotoFor(
  library: readonly { id: string; subject: string; hasAlpha?: boolean }[],
  variant: {
    factIds: readonly string[]
    visual: { headline: string; subline: string | null }
    photoId?: string | null
  },
  context: { factStatements: ReadonlyMap<string, string>; topic: string },
): ChosenPhoto | null {
  const facts = variant.factIds.map((id) => context.factStatements.get(id) ?? '').join(' ')
  // The slot's topic and the picture's own words say which product the post is about; the facts only support it.
  const about = [context.topic, variant.visual.headline, variant.visual.subline ?? ''].join(' ')
  return choosePhoto(library, `${facts} ${about}`, variant.photoId, about)
}

export function renderPicture(input: {
  headline: string
  subline: string | null
  brandName: string
  colours: PostColours
  channel: string
  photo: PostPhoto | null
  // The owner's choices from the fixed lists; absent means the brand's colours and the band at the foot.
  background?: PostBackground | null
  layout?: PostLayout | null
  // The picture maker's designed poster for a post with no photo: only a post made by it asks for this.
  design?: { cta: string; caption: string | null }
}): string {
  if (input.design !== undefined && input.photo === null)
    return renderDesignedSvg({
      headline: input.headline,
      subline: input.subline,
      caption: input.design.caption,
      brandName: input.brandName,
      colours: input.colours,
      aspect: aspectOf(input.channel),
      cta: input.design.cta,
    })
  return renderPostSvg({
    background: input.background ?? null,
    layout: input.layout ?? null,
    headline: input.headline,
    subline: input.subline,
    brandName: input.brandName,
    colours: input.colours,
    ...(input.photo === null
      ? {}
      : {
          photo: {
            mediaType: input.photo.mediaType,
            base64: input.photo.base64,
            width: input.photo.width,
            height: input.photo.height,
            orientation: input.photo.orientation,
            // Only a photo that has transparency says so: a plain photo's picture is drawn exactly as it always was.
            ...(input.photo.hasAlpha === true ? { hasAlpha: true } : {}),
          },
          aspect: aspectOf(input.channel),
        }),
  })
}
