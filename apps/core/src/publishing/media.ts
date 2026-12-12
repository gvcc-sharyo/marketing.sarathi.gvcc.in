import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import type { PoolClient } from '@mkt/db'
import sharp from 'sharp'

// The picture of a post, made ready for a platform (plan task 5, R165): the SVG the template wrote becomes a PNG.
// The rasterizer is the free resvg (no browser). It does not read WebP and it ignores the turn a phone writes into a
// photo (EXIF orientation), so every photo inside the picture is first turned upright and a WebP is made a PNG by
// sharp. The words are drawn with the fonts kept in this folder, so a picture looks the same on every host.

const FONTS = join(import.meta.dirname, 'fonts')
const FONT_OPTIONS = {
  loadSystemFonts: false,
  fontFiles: [
    'LiberationSans-Regular.ttf',
    'LiberationSans-Bold.ttf',
    'NotoSansDevanagari-Regular.ttf',
    'NotoSansDevanagari-Bold.ttf',
  ].map((file) => join(FONTS, file)),
  // The template names Helvetica, Arial, sans-serif: neither of the first two is installed, so the last decides.
  defaultFontFamily: 'Liberation Sans',
  sansSerifFamily: 'Liberation Sans',
}

export interface PostMedia {
  mime: 'image/png'
  bytes: Buffer
  width: number
  height: number
  sha256: string
}

const EMBEDDED = /href="data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)"/g

// Every photo inside the picture, upright and in a format the rasterizer reads.
export async function prepareEmbedded(svg: string): Promise<string> {
  const found = [...svg.matchAll(EMBEDDED)]
  if (found.length === 0) return svg
  let out = svg
  for (const match of found) {
    const [whole, mime, base64] = match
    if (whole === undefined || mime === undefined || base64 === undefined) continue
    const bytes = Buffer.from(base64, 'base64')
    const meta = await sharp(bytes).metadata()
    const turned = (meta.orientation ?? 1) > 1
    if (mime !== 'image/webp' && !turned) continue
    const upright = sharp(bytes).rotate()
    const made =
      mime === 'image/jpeg' ? await upright.jpeg({ quality: 92 }).toBuffer() : await upright.png().toBuffer()
    const outMime = mime === 'image/jpeg' ? 'image/jpeg' : 'image/png'
    out = out.replace(whole, `href="data:${outMime};base64,${made.toString('base64')}"`)
  }
  return out
}

export async function renderPostMedia(svg: string): Promise<PostMedia> {
  const ready = await prepareEmbedded(svg)
  const rendered = new Resvg(ready, { font: FONT_OPTIONS, fitTo: { mode: 'original' } }).render()
  const bytes = Buffer.from(rendered.asPng())
  return {
    mime: 'image/png',
    bytes,
    width: rendered.width,
    height: rendered.height,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

// Keeps the picture once per brand, by the hash of its bytes; returns the hash. `client` runs inside withBrand.
export async function storePostMedia(client: PoolClient, brandId: string, media: PostMedia): Promise<string> {
  await client.query(
    `insert into app.post_media (brand_id, sha256, mime, bytes, width, height) values ($1, $2, $3, $4, $5, $6)
     on conflict (brand_id, sha256) do nothing`,
    [brandId, media.sha256, media.mime, media.bytes, media.width, media.height],
  )
  return media.sha256
}

export { MEDIA_ADDRESS_MINUTES, mediaAddress, readMediaAddress } from '@mkt/shared'
