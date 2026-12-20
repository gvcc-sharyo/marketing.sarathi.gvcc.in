import { withBrand, type Pool } from '@mkt/db'
import { AppError } from '../errors.ts'
import {
  addUpload,
  ALT_MAX,
  readPhotoFile,
  retirePhoto,
  TITLE_MAX,
  type PhotoDeps,
} from '../photos/library.ts'
import { checkVideo, storeVideo, videoMimeOf } from './post-video.ts'

// The customer's Content library (docs/mockups/c-content.html): the pictures and videos the owner added, as one list.
// The bytes stay where they were already kept (a picture in app.brand_photo, a video in app.post_video); app.content_file
// adds the file's name and who confirmed they may use it. A picture is named by its photo id, a video by its hash.

export const LIBRARY_VIDEO_MAX = 30
export const LIBRARY_LIST_MAX = 200
const NO_RIGHTS = 'Tick the box to confirm you have the right to use these files.'
const UNNAMED_VIDEO = 'Video added to a post'

export interface ContentFileView {
  id: string
  kind: 'picture' | 'video'
  title: string
  mime: string
  sizeBytes: number
  width: number | null
  height: number | null
  // How many posts use this file (any version of the post).
  usedIn: number
  // The owner ticked that they have the right to use it, when adding it here.
  rightsConfirmed: boolean
  addedAt: string
}

const SHA = /^[0-9a-f]{64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const notFound = () => new AppError(404, 'not_found', 'There is nothing at this address.')

// The name a file is shown under: what the device called it, on one line, within the limit.
export function fileTitle(name: string): string {
  const clean = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TITLE_MAX)
  return clean === '' ? 'file' : clean
}

// The words a picture is described by until the owner writes better ones (they are read by the headline check).
function altOfTitle(title: string): string {
  const words = title
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim()
    .slice(0, ALT_MAX)
  return words === '' ? 'picture' : words
}

interface Row {
  kind: 'picture' | 'video'
  id: string
  title: string
  mime: string
  size_bytes: string
  width: number | null
  height: number | null
  used_in: number
  rights: boolean
  created_at: Date
}

const viewOf = (r: Row): ContentFileView => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  mime: r.mime,
  sizeBytes: Number(r.size_bytes),
  width: r.width,
  height: r.height,
  usedIn: r.used_in,
  rightsConfirmed: r.rights,
  addedAt: r.created_at.toISOString(),
})

const LIST_SQL = `
  select * from (
    select 'picture'::text as kind, p.id::text as id, coalesce(cf.title, p.title) as title, p.mime,
           p.size_bytes::text as size_bytes, p.width, p.height,
           (select count(distinct v.content_item_id)::int from app.content_version v
             where v.brand_id = p.brand_id
               and (v.provenance #>> '{visual,finishedId}' = p.id::text or v.provenance #>> '{visual,photoId}' = p.id::text)) as used_in,
           coalesce(cf.rights_confirmed_at is not null, false) as rights,
           coalesce(cf.created_at, p.created_at) as created_at
      from app.brand_photo p
      left join app.content_file cf on cf.brand_id = p.brand_id and cf.photo_id = p.id
     where p.brand_id = $1 and p.status = 'active' and p.source = 'uploaded'
    union all
    select 'video'::text, pv.sha256, coalesce(cf.title, '${UNNAMED_VIDEO}'), pv.media_type,
           pv.byte_length::text, null::int, null::int,
           (select count(distinct v.content_item_id)::int from app.content_version v
             where v.brand_id = pv.brand_id and v.provenance #>> '{visual,videoSha256}' = pv.sha256) as used_in,
           coalesce(cf.rights_confirmed_at is not null, false),
           coalesce(cf.created_at, pv.created_at)
      from app.post_video pv
      left join app.content_file cf on cf.brand_id = pv.brand_id and cf.video_sha256 = pv.sha256
     where pv.brand_id = $1 and cf.removed_at is null
  ) files
  order by created_at desc, id
  limit ${LIBRARY_LIST_MAX}`

export async function listContentFiles(pool: Pool, brandId: string): Promise<ContentFileView[]> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<Row>(LIST_SQL, [brandId])
    return found.rows.map(viewOf)
  })
}

export interface AddFileInput {
  brandId: string
  actorId: string
  bytes: Buffer
  fileName: string
  rightsConfirmed: boolean
}

// One file, from the raw bytes: what it is is decided by the bytes, never by what the device says. A picture goes through
// the same gate as every picture (3 MB, metadata cut out); a video is kept as it came (100 MB, never re-encoded).
export async function addContentFile(
  pool: Pool,
  deps: PhotoDeps,
  input: AddFileInput,
): Promise<ContentFileView> {
  if (!input.rightsConfirmed) throw new AppError(400, 'rights_not_confirmed', NO_RIGHTS)
  const title = fileTitle(input.fileName)
  if (videoMimeOf(input.bytes) !== null) return addVideo(pool, deps, input, title)
  const picture = await addUpload(pool, deps, {
    kind: 'finished',
    brandId: input.brandId,
    actorId: input.actorId,
    bytes: input.bytes,
    title,
    subject: '',
    alt: altOfTitle(title),
  })
  await withBrand(pool, input.brandId, async (client) => {
    await client.query(
      `insert into app.content_file (brand_id, kind, photo_id, title, rights_confirmed_by, rights_confirmed_at)
       values ($1, 'picture', $2, $3, $4, now())`,
      [input.brandId, picture.id, title, input.actorId],
    )
    await deps.audit.record(
      {
        action: 'content_file.added',
        actor: input.actorId,
        brandId: input.brandId,
        subject: picture.id,
        outcome: 'success',
        detail: { kind: 'picture', photoId: picture.id, rightsConfirmed: true },
      },
      client,
    )
  })
  const [added] = (await listContentFiles(pool, input.brandId)).filter((f) => f.id === picture.id)
  if (!added) throw notFound()
  return added
}

async function addVideo(
  pool: Pool,
  deps: PhotoDeps,
  input: AddFileInput,
  title: string,
): Promise<ContentFileView> {
  const video = checkVideo(input.bytes)
  await withBrand(pool, input.brandId, async (client) => {
    await client.query(`select pg_advisory_xact_lock(hashtextextended('content_file:' || $1::text, 0))`, [
      input.brandId,
    ])
    const existing = await client.query<{ removed_at: Date | null }>(
      `select removed_at from app.content_file where brand_id = $1 and video_sha256 = $2`,
      [input.brandId, video.sha256],
    )
    if (existing.rows[0] !== undefined && existing.rows[0].removed_at === null)
      throw new AppError(409, 'duplicate_file', 'This video is already in your uploads.')
    const held = await client.query<{ n: number }>(
      `select count(*)::int as n from app.post_video pv
         left join app.content_file cf on cf.brand_id = pv.brand_id and cf.video_sha256 = pv.sha256
        where pv.brand_id = $1 and cf.removed_at is null and pv.sha256 <> $2`,
      [input.brandId, video.sha256],
    )
    if ((held.rows[0]?.n ?? 0) >= LIBRARY_VIDEO_MAX)
      throw new AppError(
        409,
        'library_full',
        `Your uploads hold ${LIBRARY_VIDEO_MAX} videos, the most they can. Remove one you no longer use first.`,
      )
    await storeVideo(client, input.brandId, input.bytes, video.mime, video.sha256)
    await client.query(
      `insert into app.content_file (brand_id, kind, video_sha256, title, rights_confirmed_by, rights_confirmed_at)
       values ($1, 'video', $2, $3, $4, now())
       on conflict (brand_id, video_sha256) where video_sha256 is not null
       do update set title = excluded.title, rights_confirmed_by = excluded.rights_confirmed_by,
                     rights_confirmed_at = excluded.rights_confirmed_at,
                     created_at = now(), removed_at = null`,
      [input.brandId, video.sha256, title, input.actorId],
    )
    await deps.audit.record(
      {
        action: 'content_file.added',
        actor: input.actorId,
        brandId: input.brandId,
        subject: video.sha256,
        outcome: 'success',
        detail: {
          kind: 'video',
          sha256: video.sha256,
          mediaType: video.mime,
          byteLength: input.bytes.length,
          rightsConfirmed: true,
        },
      },
      client,
    )
  })
  const [added] = (await listContentFiles(pool, input.brandId)).filter((f) => f.id === video.sha256)
  if (!added) throw notFound()
  return added
}

// Takes a file out of the library: no new post uses it. A post that already uses it keeps it.
export async function removeContentFile(
  pool: Pool,
  deps: PhotoDeps,
  input: { brandId: string; actorId: string; fileId: string },
): Promise<void> {
  if (UUID.test(input.fileId)) {
    await retirePhoto(pool, deps, { brandId: input.brandId, actorId: input.actorId, photoId: input.fileId })
    return
  }
  if (!SHA.test(input.fileId)) throw notFound()
  await withBrand(pool, input.brandId, async (client) => {
    const held = await client.query(`select 1 from app.post_video where brand_id = $1 and sha256 = $2`, [
      input.brandId,
      input.fileId,
    ])
    if ((held.rowCount ?? 0) === 0) throw notFound()
    await client.query(
      `insert into app.content_file (brand_id, kind, video_sha256, title, removed_at)
       values ($1, 'video', $2, '${UNNAMED_VIDEO}', now())
       on conflict (brand_id, video_sha256) where video_sha256 is not null
       do update set removed_at = coalesce(app.content_file.removed_at, now())`,
      [input.brandId, input.fileId],
    )
    await deps.audit.record(
      {
        action: 'content_file.removed',
        actor: input.actorId,
        brandId: input.brandId,
        subject: input.fileId,
        outcome: 'success',
        detail: { kind: 'video', sha256: input.fileId },
      },
      client,
    )
  })
}

export type ContentFileBytes =
  | { kind: 'picture'; mime: string; bytes: Buffer }
  | { kind: 'video'; mime: string; sha256: string; byteLength: number; filename: string }

// What serves a file: a picture's bytes whole, or a video's description (the bytes are read in pieces).
export async function contentFileBytes(
  pool: Pool,
  brandId: string,
  fileId: string,
): Promise<ContentFileBytes> {
  if (UUID.test(fileId)) {
    const file = await readPhotoFile(pool, brandId, fileId)
    return { kind: 'picture', ...file }
  }
  if (!SHA.test(fileId)) throw notFound()
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<{
      media_type: string
      byte_length: string
      title: string | null
      removed_at: Date | null
    }>(
      `select pv.media_type, pv.byte_length::text, cf.title, cf.removed_at
         from app.post_video pv
         left join app.content_file cf on cf.brand_id = pv.brand_id and cf.video_sha256 = pv.sha256
        where pv.brand_id = $1 and pv.sha256 = $2`,
      [brandId, fileId],
    )
    const row = found.rows[0]
    if (row === undefined) throw notFound()
    const ext =
      row.media_type === 'video/webm' ? 'webm' : row.media_type === 'video/quicktime' ? 'mov' : 'mp4'
    // The extension is the file's own kind, whatever the name it was added under ended with.
    const base =
      (row.title ?? 'video')
        .replace(/\.[a-z0-9]{2,5}$/i, '')
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'video'
    return {
      kind: 'video',
      mime: row.media_type,
      sha256: fileId,
      byteLength: Number(row.byte_length),
      filename: `${base}.${ext}`,
    }
  })
}
