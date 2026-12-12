import { createHash } from 'node:crypto'
import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import {
  normaliseImageHost,
  ownSiteHost,
  PHOTO_MAX_BYTES,
  FINISHED_MAX_BYTES,
  PHOTO_MAX_CANDIDATES,
  PHOTO_MAX_LIVE,
  PHOTO_MAX_STORED,
  photoUrlProblem,
  photoHasAlpha,
  photoOrientation,
  sniffPhoto,
  stripPhotoMetadata,
  type PhotoMime,
} from '@mkt/shared'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'

// The brand's photo library (docs/plans/2026-12-09-photo-posts.md). The type of a file is what its bytes say, its
// metadata is cut out before it is kept, one picture is held once, and every query runs inside withBrand.

export interface PhotoDeps {
  audit: AuditSink
  now?: () => Date
}

export const TITLE_MAX = 120
export const SUBJECT_MAX = 120
export const ALT_MAX = 300
const CANDIDATE_DAYS = 1
const IMPORT_STALE_MINUTES = 10

export type PictureKind = 'photo' | 'finished'

export interface PhotoView {
  id: string
  kind: PictureKind
  status: 'candidate' | 'active' | 'retired'
  title: string
  alt: string
  subject: string
  mime: PhotoMime
  width: number
  height: number
  sizeBytes: number
  // The file carries transparency (a cut-out): read from the format flags of its bytes, never stored.
  transparent: boolean
  source: 'uploaded' | 'imported'
  sourceHost: string | null
  sourceUrl: string | null
  createdAt: string
}

export interface ImportView {
  id: string
  url: string
  status: 'requested' | 'working' | 'done' | 'failed'
  message: string | null
  found: number
  createdAt: string
}

interface PhotoRow {
  id: string
  kind: PictureKind
  status: PhotoView['status']
  title: string
  alt: string
  subject: string
  mime: PhotoMime
  width: number
  height: number
  size_bytes: number
  // The first bytes of the file: enough to read its format flags.
  head: Buffer
  source: PhotoView['source']
  source_host: string | null
  source_url: string | null
  created_at: Date
}
// `head` is the start of the file (64 KB), which holds every flag `photoHasAlpha` reads: the pictures are not loaded whole.
export const HEAD_BYTES = 65_536
const COLUMNS = `id, kind, status, title, alt, subject, mime, width, height, size_bytes, substring(bytes from 1 for ${HEAD_BYTES}) as head, source, source_host, source_url, created_at`
const viewOf = (r: PhotoRow): PhotoView => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  title: r.title,
  alt: r.alt,
  subject: r.subject,
  mime: r.mime,
  width: r.width,
  height: r.height,
  sizeBytes: r.size_bytes,
  transparent: photoHasAlpha(r.head),
  source: r.source,
  sourceHost: r.source_host,
  sourceUrl: r.source_url,
  createdAt: r.created_at.toISOString(),
})

const notFound = () => new AppError(404, 'not_found', 'There is nothing at this address.')
const WORDS = 'Say which product the photo shows, and describe it in a few words.'

// Words the owner typed: trimmed, one line, not empty, within the limit. Plain refusal otherwise.
export function photoWord(value: unknown, max: number, what: string): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  // eslint-disable-next-line no-control-regex
  if (text === '' || text.length > max || /[\u0000-\u001f\u007f]/.test(text))
    throw new AppError(400, 'photo_words', `${WORDS} (${what}: 1 to ${max} characters.)`)
  return text
}

// A title from the last part of a picture's address: percent-escapes undone when they are well formed (a bad one is
// kept as it is), one line, the same rules as words an owner types, and a plain word when nothing usable is left.
export function titleOfAddress(address: string): string {
  let last = 'photo'
  try {
    last = new URL(address).pathname.split('/').pop() || 'photo'
  } catch {
    // Keep the plain word.
  }
  let text = last
  try {
    text = decodeURIComponent(last)
  } catch {
    // A broken escape: the name as it is.
  }
  const clean = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TITLE_MAX)
  return clean === '' ? 'photo' : clean
}

export interface Checked {
  bytes: Buffer
  mime: PhotoMime
  width: number
  height: number
  sha256: string
  removed: number
}

const megabytes = (n: number) => Math.max(0.1, Math.ceil((n / 1_048_576) * 10) / 10)

// The one gate every picture passes, from the owner or from a worker: size, type by magic bytes, metadata removed.
export function checkPicture(bytes: Buffer, kind: PictureKind = 'photo'): Checked {
  const limit = kind === 'finished' ? FINISHED_MAX_BYTES : PHOTO_MAX_BYTES
  if (bytes.length > limit)
    throw new AppError(
      413,
      'too_large',
      `This ${kind === 'finished' ? 'picture' : 'photo'} is ${megabytes(bytes.length)} MB; the limit is ${kind === 'finished' ? '3' : '1.5'} MB. Save it smaller and add it again.`,
    )
  const seen = sniffPhoto(bytes)
  const clean = seen === null ? null : stripPhotoMetadata(bytes, seen.mime)
  const again = clean === null ? null : sniffPhoto(clean)
  if (seen === null || clean === null || again === null)
    throw new AppError(
      415,
      'unsupported_type',
      'This is not a JPEG, PNG or WebP picture, or it is too small or too large to use. Save it as one of those and try again.',
    )
  return {
    bytes: clean,
    mime: again.mime,
    width: again.width,
    height: again.height,
    sha256: createHash('sha256').update(clean).digest('hex'),
    removed: bytes.length - clean.length,
  }
}

async function lockLibrary(client: PoolClient, brandId: string): Promise<void> {
  await client.query(`select pg_advisory_xact_lock(hashtextextended('brand_photo:' || $1::text, 0))`, [
    brandId,
  ])
}

async function counts(
  client: PoolClient,
  brandId: string,
): Promise<{ live: number; finished: number; candidates: number; stored: number }> {
  const found = await client.query<{ live: number; finished: number; candidates: number; stored: number }>(
    `select count(*) filter (where status = 'active' and kind = 'photo')::int as live,
            count(*) filter (where status = 'active' and kind = 'finished')::int as finished,
            count(*) filter (where status = 'candidate')::int as candidates,
            count(*) filter (where status in ('active','retired'))::int as stored
       from app.brand_photo where brand_id = $1`,
    [brandId],
  )
  return found.rows[0]!
}

const libraryFull = (kind: PictureKind = 'photo') =>
  new AppError(
    409,
    'library_full',
    kind === 'finished'
      ? `The library holds ${PHOTO_MAX_LIVE} finished pictures, the most it can. Retire one you no longer use first.`
      : `The library holds ${PHOTO_MAX_LIVE} photos, the most it can. Retire one you no longer use first.`,
  )
const storeFull = () =>
  new AppError(
    409,
    'library_store_full',
    `The library keeps ${PHOTO_MAX_STORED} photos in all, including the ones taken out of use. Delete a photo you took out of use first.`,
  )
const duplicate = () =>
  new AppError(
    409,
    'duplicate_photo',
    'This photo is already in your library (or waiting for you to confirm).',
  )

async function alreadyHeld(client: PoolClient, brandId: string, sha256: string): Promise<boolean> {
  const found = await client.query(
    `select 1 from app.brand_photo where brand_id = $1 and sha256 = $2 and status in ('candidate','active')`,
    [brandId, sha256],
  )
  return (found.rowCount ?? 0) > 0
}

export async function addUpload(
  pool: Pool,
  deps: PhotoDeps,
  input: {
    brandId: string
    actorId: string
    bytes: Buffer
    title: string
    subject: string
    alt: string
    kind?: PictureKind
  },
): Promise<PhotoView> {
  const kind = input.kind ?? 'photo'
  const picture = checkPicture(input.bytes, kind)
  return withBrand(pool, input.brandId, async (client) => {
    await lockLibrary(client, input.brandId)
    const held = await counts(client, input.brandId)
    if ((kind === 'finished' ? held.finished : held.live) >= PHOTO_MAX_LIVE) throw libraryFull(kind)
    if (held.stored >= PHOTO_MAX_STORED) throw storeFull()
    if (await alreadyHeld(client, input.brandId, picture.sha256)) throw duplicate()
    const made = await client.query<PhotoRow>(
      `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source, created_by, decided_at, kind)
       values ($1, 'active', $2, $3, $4, $5, $6, $7, $8, $9, $10, 'uploaded', $11, now(), $12) returning ${COLUMNS}`,
      [
        input.brandId,
        picture.bytes,
        picture.bytes.length,
        picture.mime,
        picture.width,
        picture.height,
        picture.sha256,
        input.title,
        input.alt,
        input.subject,
        input.actorId,
        kind,
      ],
    )
    const photo = viewOf(made.rows[0]!)
    await deps.audit.record(
      {
        action: 'photo.added',
        actor: input.actorId,
        brandId: input.brandId,
        subject: photo.id,
        outcome: 'success',
        detail: {
          photoId: photo.id,
          kind,
          source: 'uploaded',
          mime: photo.mime,
          sizeBytes: photo.sizeBytes,
          metadataBytesRemoved: picture.removed,
          sha256: picture.sha256,
        },
      },
      client,
    )
    return photo
  })
}

export async function listPhotos(
  pool: Pool,
  brandId: string,
): Promise<{
  photos: PhotoView[]
  import: ImportView | null
  imageHost: string | null
  limits: {
    live: number
    finished: number
    liveMax: number
    candidates: number
    candidatesMax: number
    stored: number
    storedMax: number
  }
}> {
  return withBrand(pool, brandId, async (client) => {
    const rows = await client.query<PhotoRow>(
      `select ${COLUMNS} from app.brand_photo
        where brand_id = $1 and (status in ('active','retired') or (status = 'candidate' and created_at > now() - make_interval(days => $2)))
        order by (status = 'candidate') desc, (status = 'retired'), created_at, id`,
      [brandId, CANDIDATE_DAYS],
    )
    const latest = await client.query<{
      id: string
      url: string
      status: ImportView['status']
      message: string | null
      found: number
      created_at: Date
    }>(
      `select id, url, status, message, found, created_at from app.photo_import
        where brand_id = $1 order by created_at desc, id limit 1`,
      [brandId],
    )
    const i = latest.rows[0]
    const stale =
      i !== undefined &&
      (i.status === 'requested' || i.status === 'working') &&
      Date.now() - i.created_at.getTime() > IMPORT_STALE_MINUTES * 60_000
    return {
      photos: rows.rows.map(viewOf),
      imageHost: await imageHostOf(client, brandId),
      import:
        i === undefined
          ? null
          : {
              id: i.id,
              url: i.url,
              status: stale ? 'failed' : i.status,
              message: stale ? 'The import took too long. Try again.' : i.message,
              found: i.found,
              createdAt: i.created_at.toISOString(),
            },
      limits: {
        live: rows.rows.filter((r) => r.status === 'active' && r.kind === 'photo').length,
        finished: rows.rows.filter((r) => r.status === 'active' && r.kind === 'finished').length,
        liveMax: PHOTO_MAX_LIVE,
        candidates: rows.rows.filter((r) => r.status === 'candidate').length,
        candidatesMax: PHOTO_MAX_CANDIDATES,
        stored: rows.rows.filter((r) => r.status !== 'candidate').length,
        storedMax: PHOTO_MAX_STORED,
      },
    }
  })
}

// The bytes of a photo that is in force or waiting for the owner (and a retired one, for the list the owner may delete from), in this brand only.
export async function readPhotoFile(
  pool: Pool,
  brandId: string,
  photoId: string,
): Promise<{ mime: string; bytes: Buffer }> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<{ mime: string; bytes: Buffer }>(
      `select mime, bytes from app.brand_photo where brand_id = $1 and id = $2 and status in ('active','candidate','retired')`,
      [brandId, photoId],
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  })
}

async function lockPhoto(client: PoolClient, brandId: string, photoId: string): Promise<PhotoRow> {
  const found = await client.query<PhotoRow>(
    `select ${COLUMNS} from app.brand_photo where brand_id = $1 and id = $2 for update`,
    [brandId, photoId],
  )
  if (!found.rows[0]) throw notFound()
  return found.rows[0]
}

const notInForce = () => new AppError(409, 'not_active', 'This photo is no longer in your library.')

export async function editPhoto(
  pool: Pool,
  deps: PhotoDeps,
  input: {
    brandId: string
    actorId: string
    photoId: string
    change: { title?: string; subject?: string; alt?: string }
  },
): Promise<PhotoView> {
  return withBrand(pool, input.brandId, async (client) => {
    const before = await lockPhoto(client, input.brandId, input.photoId)
    if (before.status !== 'active') throw notInForce()
    const next = { ...{ title: before.title, subject: before.subject, alt: before.alt }, ...input.change }
    if (before.kind === 'photo' && next.subject === '')
      throw new AppError(400, 'photo_words', `${WORDS} (product: 1 to ${SUBJECT_MAX} characters.)`)
    const made = await client.query<PhotoRow>(
      `update app.brand_photo set title = $3, subject = $4, alt = $5 where brand_id = $1 and id = $2 returning ${COLUMNS}`,
      [input.brandId, input.photoId, next.title, next.subject, next.alt],
    )
    await deps.audit.record(
      {
        action: 'photo.edited',
        actor: input.actorId,
        brandId: input.brandId,
        subject: input.photoId,
        outcome: 'success',
        detail: {
          photoId: input.photoId,
          from: { subject: before.subject, alt: before.alt, title: before.title },
          to: next,
        },
      },
      client,
    )
    return viewOf(made.rows[0]!)
  })
}

export async function retirePhoto(
  pool: Pool,
  deps: PhotoDeps,
  input: { brandId: string; actorId: string; photoId: string },
): Promise<void> {
  await withBrand(pool, input.brandId, async (client) => {
    const before = await lockPhoto(client, input.brandId, input.photoId)
    if (before.status !== 'active') throw notInForce()
    await client.query(
      `update app.brand_photo set status = 'retired', decided_at = now() where brand_id = $1 and id = $2`,
      [input.brandId, input.photoId],
    )
    await deps.audit.record(
      {
        action: 'photo.retired',
        actor: input.actorId,
        brandId: input.brandId,
        subject: input.photoId,
        outcome: 'success',
        detail: { photoId: input.photoId, subject: before.subject },
      },
      client,
    )
  })
}

// Deletes a photo that was taken out of use, for good, when no version of any post shows it. Audited without bytes.
export async function deleteRetiredPhoto(
  pool: Pool,
  deps: PhotoDeps,
  input: { brandId: string; actorId: string; photoId: string },
): Promise<void> {
  await withBrand(pool, input.brandId, async (client) => {
    const before = await lockPhoto(client, input.brandId, input.photoId)
    if (before.status !== 'retired')
      throw new AppError(409, 'not_retired', 'Take the photo out of use first. Only then can it be deleted.')
    const shown = await client.query(
      `select 1 from app.content_version where brand_id = $1 and provenance::text like '%' || $2::text || '%' limit 1`,
      [input.brandId, input.photoId],
    )
    if ((shown.rowCount ?? 0) > 0)
      throw new AppError(
        409,
        'photo_in_use',
        'A post was made with this photo, so it cannot be deleted. It stays out of use.',
      )
    await client.query('delete from app.brand_photo where brand_id = $1 and id = $2', [
      input.brandId,
      input.photoId,
    ])
    await deps.audit.record(
      {
        action: 'photo.deleted',
        actor: input.actorId,
        brandId: input.brandId,
        subject: input.photoId,
        outcome: 'success',
        detail: { photoId: input.photoId, subject: before.subject },
      },
      client,
    )
  })
}

export async function confirmCandidate(
  pool: Pool,
  deps: PhotoDeps,
  input: {
    brandId: string
    actorId: string
    photoId: string
    title: string | null
    subject: string
    alt: string
  },
): Promise<PhotoView> {
  return withBrand(pool, input.brandId, async (client) => {
    await lockLibrary(client, input.brandId)
    const before = await lockPhoto(client, input.brandId, input.photoId)
    if (before.status !== 'candidate')
      throw new AppError(409, 'not_a_candidate', 'This photo is not waiting for you to confirm.')
    const held = await counts(client, input.brandId)
    if (held.live >= PHOTO_MAX_LIVE) throw libraryFull()
    if (held.stored >= PHOTO_MAX_STORED) throw storeFull()
    const made = await client.query<PhotoRow>(
      `update app.brand_photo set status = 'active', title = $3, subject = $4, alt = $5, decided_at = now()
        where brand_id = $1 and id = $2 returning ${COLUMNS}`,
      [input.brandId, input.photoId, input.title ?? before.title, input.subject, input.alt],
    )
    await deps.audit.record(
      {
        action: 'photo.added',
        actor: input.actorId,
        brandId: input.brandId,
        subject: input.photoId,
        outcome: 'success',
        detail: {
          photoId: input.photoId,
          source: 'imported',
          sourceHost: before.source_host,
          sourceUrl: before.source_url,
          mime: before.mime,
          sizeBytes: before.size_bytes,
        },
      },
      client,
    )
    return viewOf(made.rows[0]!)
  })
}

export async function discardCandidate(
  pool: Pool,
  deps: PhotoDeps,
  input: { brandId: string; actorId: string; photoId: string },
): Promise<void> {
  await withBrand(pool, input.brandId, async (client) => {
    const before = await lockPhoto(client, input.brandId, input.photoId)
    if (before.status !== 'candidate')
      throw new AppError(409, 'not_a_candidate', 'This photo is not waiting for you to confirm.')
    await client.query('delete from app.brand_photo where brand_id = $1 and id = $2', [
      input.brandId,
      input.photoId,
    ])
    await deps.audit.record(
      {
        action: 'photo.candidate_discarded',
        actor: input.actorId,
        brandId: input.brandId,
        subject: input.photoId,
        outcome: 'success',
        detail: { photoId: input.photoId, sourceUrl: before.source_url },
      },
      client,
    )
  })
}

// ---- Add from my website: the core only queues and receives; the worker is the one that reaches the internet ----

async function ownHostOf(client: PoolClient, brandId: string): Promise<string | null> {
  const found = await client.query<{ website: string | null }>(
    `select intake->>'website' as website from app.onboarding where brand_id = $1`,
    [brandId],
  )
  return ownSiteHost(found.rows[0]?.website)
}

// ---- The brand's image host (set by the platform owner only) ----

export async function imageHostOf(client: PoolClient, brandId: string): Promise<string | null> {
  const found = await client.query<{ host: string }>(
    'select host from app.brand_image_host where brand_id = $1',
    [brandId],
  )
  return found.rows[0]?.host ?? null
}

export async function setImageHost(
  pool: Pool,
  deps: PhotoDeps,
  input: { brandId: string; actorId: string; host: string | null },
): Promise<{ imageHost: string | null }> {
  let host: string | null = null
  if (input.host !== null && input.host.trim() !== '') {
    const checked = normaliseImageHost(input.host)
    if ('problem' in checked) throw new AppError(400, 'image_host_refused', checked.problem)
    host = checked.host
  }
  return withBrand(pool, input.brandId, async (client) => {
    await lockLibrary(client, input.brandId)
    const before = await imageHostOf(client, input.brandId)
    if (before === host) return { imageHost: host }
    if (host === null)
      await client.query('delete from app.brand_image_host where brand_id = $1', [input.brandId])
    else if (before === null)
      await client.query('insert into app.brand_image_host (brand_id, host, set_by) values ($1, $2, $3)', [
        input.brandId,
        host,
        input.actorId,
      ])
    else
      await client.query(
        'update app.brand_image_host set host = $2, set_by = $3, set_at = now() where brand_id = $1',
        [input.brandId, host, input.actorId],
      )
    await deps.audit.record(
      {
        action: 'brand.image_host_set',
        actor: input.actorId,
        brandId: input.brandId,
        subject: input.brandId,
        outcome: 'success',
        detail: { from: before, to: host },
      },
      client,
    )
    return { imageHost: host }
  })
}

export async function requestImport(
  pool: Pool,
  deps: PhotoDeps,
  input: { brandId: string; actorId: string; url: string },
): Promise<ImportView> {
  return withBrand(pool, input.brandId, async (client) => {
    await lockLibrary(client, input.brandId)
    const host = await ownHostOf(client, input.brandId)
    if (host === null)
      throw new AppError(
        409,
        'no_website',
        "The brand's website address is not saved yet. Add it in the brand's details first.",
      )
    const problem = photoUrlProblem(input.url, host)
    if (problem !== null) throw new AppError(400, 'address_refused', problem)
    // An import that never finished (the worker went away) must not block the next one for ever.
    const stale = await client.query<{ id: string }>(
      `update app.photo_import set status = 'failed', message = 'The import took too long.', finished_at = now()
        where brand_id = $1 and status in ('requested','working') and created_at < now() - make_interval(mins => $2)
        returning id`,
      [input.brandId, IMPORT_STALE_MINUTES],
    )
    for (const { id } of stale.rows)
      await deps.audit.record(
        {
          action: 'photo.import_finished',
          actor: null,
          actorKind: 'system',
          brandId: input.brandId,
          subject: id,
          outcome: 'failure',
          detail: { importId: id, found: 0, message: 'The import took too long.', at: 'stale' },
        },
        client,
      )
    await client.query(
      `delete from app.brand_photo where brand_id = $1 and status = 'candidate' and created_at < now() - make_interval(days => $2)`,
      [input.brandId, CANDIDATE_DAYS],
    )
    if ((await counts(client, input.brandId)).candidates >= PHOTO_MAX_CANDIDATES)
      throw new AppError(
        409,
        'too_many_candidates',
        'Photos from your website are waiting for you. Add or discard them before finding more.',
      )
    const open = await client.query(
      `select 1 from app.photo_import where brand_id = $1 and status in ('requested','working')`,
      [input.brandId],
    )
    if ((open.rowCount ?? 0) > 0)
      throw new AppError(
        409,
        'import_running',
        'A search of your website is already running. Wait for it to finish.',
      )
    const made = await client.query<{ id: string; created_at: Date }>(
      `insert into app.photo_import (brand_id, url, status, requested_by) values ($1, $2, 'requested', $3) returning id, created_at`,
      [input.brandId, input.url.trim(), input.actorId],
    )
    const row = made.rows[0]!
    await deps.audit.record(
      {
        action: 'photo.import_requested',
        actor: input.actorId,
        brandId: input.brandId,
        subject: row.id,
        outcome: 'success',
        detail: { importId: row.id, url: input.url.trim(), host },
      },
      client,
    )
    return {
      id: row.id,
      url: input.url.trim(),
      status: 'requested',
      message: null,
      found: 0,
      createdAt: row.created_at.toISOString(),
    }
  })
}

export interface ClaimedImport {
  id: string
  brandId: string
  url: string
  host: string
  // The one other host the pictures may come from (exactly it), or null.
  imageHost: string | null
}

// The worker takes the oldest waiting import (or one whose worker went away). The host is worked out again here,
// from what the brand's onboarding holds now, and an address that no longer qualifies fails the import.
export async function claimImport(pool: Pool, deps: PhotoDeps): Promise<ClaimedImport | null> {
  const brands = await pool.query<{ id: string }>('select app.brands_with_photo_imports() as id')
  for (const { id: brandId } of brands.rows) {
    const claimed = await withBrand(pool, brandId, async (client): Promise<ClaimedImport | null> => {
      const next = await client.query<{ id: string; url: string }>(
        `select id, url from app.photo_import
          where brand_id = $1 and (status = 'requested' or (status = 'working' and claimed_at < now() - interval '3 minutes'))
          order by created_at limit 1 for update skip locked`,
        [brandId],
      )
      const row = next.rows[0]
      if (!row) return null
      const host = await ownHostOf(client, brandId)
      const problem =
        host === null ? 'The brand’s website address is not saved.' : photoUrlProblem(row.url, host)
      if (host === null || problem !== null) {
        const why = problem ?? 'The address is not on your own website.'
        await client.query(
          `update app.photo_import set status = 'failed', message = $3, finished_at = now() where brand_id = $1 and id = $2`,
          [brandId, row.id, why],
        )
        await deps.audit.record(
          {
            action: 'photo.import_finished',
            actor: null,
            actorKind: 'system',
            brandId,
            subject: row.id,
            outcome: 'failure',
            detail: { importId: row.id, found: 0, message: why, at: 'claim' },
          },
          client,
        )
        return null
      }
      await client.query(
        `update app.photo_import set status = 'working', claimed_at = now() where brand_id = $1 and id = $2`,
        [brandId, row.id],
      )
      const imageHost = await imageHostOf(client, brandId)
      await deps.audit.record(
        {
          action: 'photo.import_claimed',
          actor: null,
          actorKind: 'system',
          brandId,
          subject: row.id,
          outcome: 'success',
          detail: { importId: row.id, host, imageHost },
        },
        client,
      )
      return { id: row.id, brandId, url: row.url, host, imageHost }
    })
    if (claimed) return claimed
  }
  return null
}

export type CandidateOutcome = { added: true; photoId: string } | { added: false; reason: string }

// One picture found by the worker. Everything is checked again here; a picture that cannot be kept is reported
// to the worker in words and the import goes on. A source address that is not on the brand's own site is refused.
export async function acceptCandidate(
  pool: Pool,
  deps: PhotoDeps,
  input: { brandId: string; importId: string; sourceUrl: string; bytes: Buffer },
): Promise<CandidateOutcome> {
  let picture: Checked
  try {
    picture = checkPicture(input.bytes)
  } catch (error) {
    if (error instanceof AppError) return { added: false, reason: error.message }
    throw error
  }
  return withBrand(pool, input.brandId, async (client) => {
    await lockLibrary(client, input.brandId)
    const job = await client.query<{ status: string; requested_by: string | null }>(
      `select status, requested_by from app.photo_import where brand_id = $1 and id = $2 for update`,
      [input.brandId, input.importId],
    )
    if (!job.rows[0]) throw notFound()
    if (job.rows[0].status !== 'working')
      throw new AppError(409, 'import_not_working', 'This search is not running any more.')
    const host = await ownHostOf(client, input.brandId)
    // A picture may come from the own site or from exactly the brand's image host; a page never does (that is the
    // worker's own rule, and the page address was checked when the import was claimed).
    const imageHost = await imageHostOf(client, input.brandId)
    const problem = host === null ? 'no website' : photoUrlProblem(input.sourceUrl, host, imageHost)
    if (host === null || problem !== null)
      throw new AppError(400, 'address_refused', problem ?? 'The address is not on your own website.')
    if (await alreadyHeld(client, input.brandId, picture.sha256))
      return { added: false as const, reason: 'It is already in your library.' }
    const held = await counts(client, input.brandId)
    if (held.candidates >= PHOTO_MAX_CANDIDATES)
      return { added: false as const, reason: 'Too many photos are waiting for you.' }
    const sourceHost = new URL(input.sourceUrl).hostname.toLowerCase().replace(/\.$/, '')
    const title = titleOfAddress(input.sourceUrl)
    const made = await client.query<{ id: string }>(
      `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source, source_host, source_url, created_by)
       values ($1, 'candidate', $2, $3, $4, $5, $6, $7, $8, '', '', 'imported', $9, $10, $11) returning id`,
      [
        input.brandId,
        picture.bytes,
        picture.bytes.length,
        picture.mime,
        picture.width,
        picture.height,
        picture.sha256,
        title,
        sourceHost,
        input.sourceUrl.slice(0, 2000),
        job.rows[0].requested_by,
      ],
    )
    await client.query(`update app.photo_import set found = found + 1 where brand_id = $1 and id = $2`, [
      input.brandId,
      input.importId,
    ])
    await deps.audit.record(
      {
        action: 'photo.candidate_added',
        actor: null,
        actorKind: 'system',
        brandId: input.brandId,
        subject: made.rows[0]!.id,
        outcome: 'success',
        detail: { importId: input.importId, photoId: made.rows[0]!.id, sourceHost },
      },
      client,
    )
    return { added: true as const, photoId: made.rows[0]!.id }
  })
}

export async function finishImport(
  pool: Pool,
  deps: PhotoDeps,
  input: { brandId: string; importId: string; failed: boolean; message: string },
): Promise<void> {
  await withBrand(pool, input.brandId, async (client) => {
    const done = await client.query<{ found: number; requested_by: string | null }>(
      `update app.photo_import set status = $3, message = $4, finished_at = now()
        where brand_id = $1 and id = $2 and status = 'working' returning found, requested_by`,
      [input.brandId, input.importId, input.failed ? 'failed' : 'done', input.message.slice(0, 500)],
    )
    if (!done.rows[0]) throw new AppError(409, 'import_not_working', 'This search is not running any more.')
    await deps.audit.record(
      {
        action: 'photo.import_finished',
        actor: null,
        actorKind: 'system',
        brandId: input.brandId,
        subject: input.importId,
        outcome: input.failed ? 'failure' : 'success',
        detail: { importId: input.importId, found: done.rows[0].found, message: input.message.slice(0, 500) },
      },
      client,
    )
  })
}

// ---- What the post-making code reads ----

export interface LibraryPhoto {
  id: string
  subject: string
  alt: string
  mime: PhotoMime
  width: number
  height: number
  // A cut-out (the file has transparency): of two photos of one product, the choice prefers it.
  hasAlpha: boolean
}

// The photos in force, oldest first: what the writers are told (no bytes).
export async function activePhotos(client: PoolClient, brandId: string): Promise<LibraryPhoto[]> {
  const found = await client.query<{
    id: string
    subject: string
    alt: string
    mime: PhotoMime
    width: number
    height: number
    head: Buffer
  }>(
    `select id, subject, alt, mime, width, height, substring(bytes from 1 for ${HEAD_BYTES}) as head from app.brand_photo
      where brand_id = $1 and status = 'active' and kind = 'photo' order by created_at, id`,
    [brandId],
  )
  return found.rows.map(({ head, ...photo }) => ({ ...photo, hasAlpha: photoHasAlpha(head) }))
}

// One photo of this brand as a picture needs it (its bytes as base64, its size and EXIF orientation). A photo that is
// in force by default; `retiredToo` also reads a retired one, for redrawing a picture a post was already made on.
export async function photoForPicture(
  client: PoolClient,
  brandId: string,
  photoId: string,
  options: { retiredToo?: boolean; kind?: PictureKind } = {},
): Promise<{
  id: string
  subject: string
  alt: string
  mediaType: PhotoMime
  base64: string
  width: number
  height: number
  orientation: number
  // The file has transparency (a cut-out): the picture draws it whole on the chosen background.
  hasAlpha: boolean
} | null> {
  const found = await client.query<{
    id: string
    subject: string
    alt: string
    mime: PhotoMime
    bytes: Buffer
    width: number
    height: number
  }>(
    `select id, subject, alt, mime, bytes, width, height from app.brand_photo
      where brand_id = $1 and id = $2 and kind = $4 and status = any($3::text[])`,
    [brandId, photoId, options.retiredToo ? ['active', 'retired'] : ['active'], options.kind ?? 'photo'],
  )
  const row = found.rows[0]
  return row
    ? {
        id: row.id,
        subject: row.subject,
        alt: row.alt,
        mediaType: row.mime,
        base64: row.bytes.toString('base64'),
        width: row.width,
        height: row.height,
        orientation: photoOrientation(row.bytes),
        hasAlpha: photoHasAlpha(row.bytes.subarray(0, HEAD_BYTES)),
      }
    : null
}
