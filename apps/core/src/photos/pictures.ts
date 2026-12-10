import type { Pool, PoolClient } from '@mkt/db'
import { withBrand } from '@mkt/db'
import { DEFAULT_POST_COLOURS, type PostColours, type PostVariant } from '@mkt/shared'
import { createHash } from 'node:crypto'
import { photoForPicture } from './library.ts'
import { renderPicture } from '../content/picture.ts'
import { channelOfPayload } from '../content/post-checks.ts'
import { pictureChoice } from '../content/visual-choice.ts'

// The picture drawn for a post is stored once per brand, by the hash of its text (app.post_picture); a version's
// provenance keeps only that hash, and each alternative keeps the photo it was drawn on. Nothing big is copied
// from version to version (an edit, an undo and a replaced photo all copy the small provenance only).

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export async function storePicture(client: PoolClient, brandId: string, svg: string): Promise<string> {
  const sha = createHash('sha256').update(svg).digest('hex')
  await client.query(
    `insert into app.post_picture (brand_id, sha256, svg) values ($1, $2, $3) on conflict do nothing`,
    [brandId, sha, svg],
  )
  return sha
}

// A new version never copies an old version's picture text: one that still holds it inline (made before pictures
// were stored once) has it moved to the store, and the provenance keeps its hash.
export async function compactProvenance(
  client: PoolClient,
  brandId: string,
  provenance: Record<string, unknown> | null,
): Promise<Record<string, unknown>> {
  const { visual_svg: inline, ...rest } = provenance ?? {}
  if (typeof inline !== 'string' || inline === '') return rest
  return { ...rest, pictureSha256: await storePicture(client, brandId, inline) }
}

// What the item and Today replies say about a version's pictures instead of the pictures themselves.
export function publicProvenance(provenance: unknown): unknown {
  const p = record(provenance)
  if (Object.keys(p).length === 0) return provenance ?? null
  const { visual_svg: legacy, ...rest } = p
  const alternatives = Array.isArray(p.alternatives)
    ? p.alternatives.map((alt) => {
        const { visual_svg: _drop, ...kept } = record(alt)
        void _drop
        return { ...kept, picture: true }
      })
    : undefined
  return {
    ...rest,
    ...(alternatives === undefined ? {} : { alternatives }),
    picture: typeof legacy === 'string' || typeof p.pictureSha256 === 'string',
  }
}

// The text of the picture of one version: the stored one, or the one an older version kept in its provenance.
export async function versionPicture(
  pool: Pool,
  brandId: string,
  itemId: string,
  versionId: string,
): Promise<string | null> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<{ sha: string | null; legacy: string | null; svg: string | null }>(
      `select v.provenance ->> 'pictureSha256' as sha, v.provenance ->> 'visual_svg' as legacy, p.svg
         from app.content_version v
         left join app.post_picture p on p.brand_id = v.brand_id and p.sha256 = v.provenance ->> 'pictureSha256'
        where v.brand_id = $1 and v.content_item_id = $2 and v.id = $3`,
      [brandId, itemId, versionId],
    )
    const row = found.rows[0]
    return row ? (row.svg ?? (row.legacy !== null && row.legacy !== '' ? row.legacy : null)) : null
  })
}

// The picture of an alternative: kept by an older version, else drawn now from its words and the photo it used.
export async function alternativePicture(
  pool: Pool,
  brandId: string,
  itemId: string,
  versionId: string,
  index: number,
): Promise<string | null> {
  return withBrand(pool, brandId, async (client) => {
    const found = await client.query<{
      payload: string
      provenance: Record<string, unknown> | null
      name: string
    }>(
      `select v.payload_canonical as payload, v.provenance, b.name
         from app.content_version v join app.brand b on b.id = v.brand_id
        where v.brand_id = $1 and v.content_item_id = $2 and v.id = $3`,
      [brandId, itemId, versionId],
    )
    const row = found.rows[0]
    const alt = row
      ? record((Array.isArray(row.provenance?.alternatives) ? row.provenance.alternatives : [])[index])
      : null
    if (!row || alt === null || Object.keys(alt).length === 0) return null
    if (typeof alt.visual_svg === 'string' && alt.visual_svg !== '') return alt.visual_svg
    const payload = JSON.parse(row.payload) as Record<string, unknown>
    const variant = record(alt.variant) as unknown as PostVariant
    const palette = record(record(row.provenance?.visual).palette)
    const colours: PostColours =
      typeof palette.background === 'string' &&
      typeof palette.text === 'string' &&
      typeof palette.accent === 'string'
        ? { background: palette.background, text: palette.text, accent: palette.accent }
        : DEFAULT_POST_COLOURS
    const photoId = typeof alt.photoId === 'string' ? alt.photoId : null
    // The photo may have been retired since; it is still the one the picture was made on.
    const photo =
      photoId === null ? null : await photoForPicture(client, brandId, photoId, { retiredToo: true })
    return renderPicture({
      headline: variant.visual?.headline ?? '',
      subline: variant.visual?.subline ?? null,
      brandName: row.name,
      colours,
      channel: channelOfPayload(payload),
      photo,
      ...pictureChoice(variant.visualChange, null),
    })
  })
}
