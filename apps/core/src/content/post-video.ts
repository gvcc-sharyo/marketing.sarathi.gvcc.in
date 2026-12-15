import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { createHash } from 'node:crypto'
import { AppError } from '../errors.ts'

// A post's own video (docs/superpowers/specs/2026-12-14-own-picture-or-video-design.md): the owner's file kept as it
// came, once per brand by the hash of its bytes (app.post_video). The type is decided by the bytes alone: the file's
// name and the type the browser declares are never read. Nothing is re-encoded.

export const VIDEO_MAX_BYTES = 100 * 1024 * 1024
export type VideoMime = 'video/mp4' | 'video/quicktime' | 'video/webm'
const EXTENSION: Record<VideoMime, 'mp4' | 'mov' | 'webm'> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
}

const unsupported = () =>
  new AppError(
    415,
    'unsupported_type',
    'This is not an MP4, MOV or WebM video. Save it as one of those and try again.',
  )

export function videoMimeOf(bytes: Buffer): VideoMime | null {
  if (bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp')
    return bytes.toString('latin1', 8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3)
    return 'video/webm'
  return null
}

export function checkVideo(bytes: Buffer): { mime: VideoMime; ext: 'mp4' | 'mov' | 'webm'; sha256: string } {
  const mime = videoMimeOf(bytes)
  if (mime === null) throw unsupported()
  if (bytes.length > VIDEO_MAX_BYTES)
    throw new AppError(
      413,
      'too_large',
      `This video is ${Math.ceil(bytes.length / 1_048_576)} MB; the limit is 100 MB. Save it smaller and add it again.`,
    )
  return { mime, ext: EXTENSION[mime], sha256: createHash('sha256').update(bytes).digest('hex') }
}

export async function storeVideo(
  client: PoolClient,
  brandId: string,
  bytes: Buffer,
  mime: VideoMime,
): Promise<string> {
  const sha = createHash('sha256').update(bytes).digest('hex')
  await client.query(
    `insert into app.post_video (brand_id, sha256, media_type, byte_length, bytes)
     values ($1, $2, $3, $4, $5) on conflict do nothing`,
    [brandId, sha, mime, bytes.length, bytes],
  )
  return sha
}

export async function readVideo(
  pool: Pool,
  brandId: string,
  sha256: string,
): Promise<{ bytes: Buffer; mime: VideoMime } | null> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<{ bytes: Buffer; media_type: VideoMime }>(
      `select bytes, media_type from app.post_video where brand_id = $1 and sha256 = $2`,
      [brandId, sha256],
    )
    const row = found.rows[0]
    return row ? { bytes: row.bytes, mime: row.media_type } : null
  })
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

export interface PostVideoFile {
  bytes: Buffer
  mime: VideoMime
  filename: string
}

// The video of one version of a post, with the plain file name the owner saves it under; null when the version has
// no video of its own (a picture post), the item is not a post, or the brand does not hold the bytes.
export async function postVideoFile(
  pool: Pool,
  brandId: string,
  itemId: string,
  versionId: string,
): Promise<PostVideoFile | null> {
  const meta = await withBrand(pool, brandId, async (client) => {
    const found = await client.query<{
      sha: string | null
      payload: string
      number: number
      slug: string
      kind: string
    }>(
      `select case when (v.provenance #>> '{visual,video}') = 'true' then v.provenance #>> '{visual,videoSha256}' end as sha,
              v.payload_canonical as payload, v.number, b.slug, i.kind::text as kind
         from app.content_version v
         join app.content_item i on i.brand_id = v.brand_id and i.id = v.content_item_id
         join app.brand b on b.id = v.brand_id
        where v.brand_id = $1 and v.content_item_id = $2 and v.id = $3`,
      [brandId, itemId, versionId],
    )
    return found.rows[0] ?? null
  })
  if (meta === null || meta.kind !== 'social_post' || meta.sha === null) return null
  const stored = await readVideo(pool, brandId, meta.sha)
  if (stored === null) return null
  const title = String((JSON.parse(meta.payload) as { title?: unknown }).title ?? '')
  const channel = title.includes(' post: ') ? title.slice(0, title.indexOf(' post: ')) : ''
  const name = [slug(meta.slug), slug(channel) || 'post', `v${meta.number}`].filter((p) => p !== '').join('-')
  return { bytes: stored.bytes, mime: stored.mime, filename: `${name}.${EXTENSION[stored.mime]}` }
}
