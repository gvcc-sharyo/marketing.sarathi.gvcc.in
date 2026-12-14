import { withBrand, type Pool } from '@mkt/db'
import { renderPostMedia } from '../publishing/media.ts'
import { versionPicture } from '../photos/pictures.ts'
import { channelOfPayload } from './post-checks.ts'

// The picture of a post as a file the owner uploads to the channel by hand (R173): the stored picture of the version,
// drawn to a PNG by the same rasterizer for every channel, at the size the post was drawn for. Nothing is stored and
// no new picture is made: the bytes are a function of the stored picture.

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

export interface PostDownload {
  bytes: Buffer
  width: number
  height: number
  filename: string
}

export async function postPictureDownload(
  pool: Pool,
  brandId: string,
  itemId: string,
  versionId: string,
): Promise<PostDownload | null> {
  const svg = await versionPicture(pool, brandId, itemId, versionId)
  if (svg === null) return null
  const meta = await withBrand(pool, brandId, async (client) => {
    const found = await client.query<{ payload: string; number: number; slug: string; kind: string }>(
      `select v.payload_canonical as payload, v.number, b.slug, i.kind::text as kind
         from app.content_version v
         join app.content_item i on i.brand_id = v.brand_id and i.id = v.content_item_id
         join app.brand b on b.id = v.brand_id
        where v.brand_id = $1 and v.content_item_id = $2 and v.id = $3`,
      [brandId, itemId, versionId],
    )
    return found.rows[0] ?? null
  })
  if (meta === null || meta.kind !== 'social_post') return null
  const channel = channelOfPayload(JSON.parse(meta.payload) as Record<string, unknown>)
  const media = await renderPostMedia(svg)
  const name = [slug(meta.slug), slug(channel) || 'post', `v${meta.number}`].filter((p) => p !== '').join('-')
  return { bytes: media.bytes, width: media.width, height: media.height, filename: `${name}.png` }
}
