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

// The major brands of an MP4 video. Other files that start the same way are not video: HEIC, HEIF and AVIF are still
// pictures (heic, heix, mif1, avif), M4A and M4B are audio, CRX is a camera's raw picture.
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'dash',
  'mmp4',
  'MSNV',
  'f4v ',
])

export function videoMimeOf(bytes: Buffer): VideoMime | null {
  if (bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp') {
    const brand = bytes.toString('latin1', 8, 12)
    if (brand === 'qt  ') return 'video/quicktime'
    return MP4_BRANDS.has(brand) ? 'video/mp4' : null
  }
  // WebM is an EBML file whose document type says so (a Matroska file starts the same way and is not WebM).
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3 &&
    bytes.subarray(0, 64).includes('webm')
  )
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
  sha256?: string,
): Promise<string> {
  const sha = sha256 ?? createHash('sha256').update(bytes).digest('hex')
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

export interface PostVideoMeta {
  sha256: string
  mime: VideoMime
  byteLength: number
  filename: string
  alt: string
}

// What the platform knows of the video of one version of a post (never its bytes, which are read in pieces); null
// when the version has no video of its own, the item is not a post, or the brand does not hold the file. The words the
// owner approved must name the same file: its asset in the payload is a video of this hash, whatever the provenance says.
export async function postVideoMeta(
  pool: Pool,
  brandId: string,
  itemId: string,
  versionId: string,
): Promise<PostVideoMeta | null> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<{
      sha: string | null
      payload: string
      number: number
      slug: string
      kind: string
      media_type: VideoMime | null
      byte_length: string | null
    }>(
      `select case when (v.provenance #>> '{visual,video}') = 'true' then v.provenance #>> '{visual,videoSha256}' end as sha,
              v.payload_canonical as payload, v.number, b.slug, i.kind::text as kind,
              pv.media_type, pv.byte_length::text
         from app.content_version v
         join app.content_item i on i.brand_id = v.brand_id and i.id = v.content_item_id
         join app.brand b on b.id = v.brand_id
         left join app.post_video pv on pv.brand_id = v.brand_id and pv.sha256 = v.provenance #>> '{visual,videoSha256}'
        where v.brand_id = $1 and v.content_item_id = $2 and v.id = $3`,
      [brandId, itemId, versionId],
    )
    const meta = found.rows[0]
    if (!meta || meta.kind !== 'social_post' || meta.sha === null || meta.media_type === null) return null
    const payload = JSON.parse(meta.payload) as { title?: unknown; assets?: unknown }
    const asset = (Array.isArray(payload.assets) ? payload.assets : []).find(
      (a): a is Record<string, unknown> =>
        typeof a === 'object' && a !== null && (a as { role?: unknown }).role === 'visual',
    )
    if (!asset || asset.sha256 !== `sha256:${meta.sha}` || asset.media_type !== meta.media_type) return null
    const title = String(payload.title ?? '')
    const channel = title.includes(' post: ') ? title.slice(0, title.indexOf(' post: ')) : ''
    const name = [slug(meta.slug), slug(channel) || 'post', `v${meta.number}`]
      .filter((p) => p !== '')
      .join('-')
    return {
      sha256: meta.sha,
      mime: meta.media_type,
      byteLength: Number(meta.byte_length),
      filename: `${name}.${EXTENSION[meta.media_type]}`,
      alt: typeof asset.alt === 'string' ? asset.alt : '',
    }
  })
}

// The most one read takes from the database: a video is sent in pieces so that no request holds the whole file.
export const VIDEO_CHUNK_BYTES = 2 * 1024 * 1024

// The bytes `start` to `start + length - 1` of a stored video (a piece of the file, read by the database).
export async function readVideoSlice(
  pool: Pool,
  brandId: string,
  sha256: string,
  start: number,
  length: number,
): Promise<Buffer> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<{ piece: Buffer }>(
      `select substring(bytes from $3::int for $4::int) as piece from app.post_video where brand_id = $1 and sha256 = $2`,
      [brandId, sha256, start + 1, length],
    )
    return found.rows[0]?.piece ?? Buffer.alloc(0)
  })
}
