import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { crc32 } from 'node:zlib'
import { AI_MARK } from '../content/ai-label.ts'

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

// The mark inside the file that other software reads: the IPTC "digital source type" of a picture made by AI, as XMP
// in a PNG text chunk, placed right after the header chunk.
const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia"/></rdf:RDF></x:xmpmeta>`

function sayAiInside(png: Buffer): Buffer {
  const afterHeader = 8 + 25 // the signature, then IHDR (length, type, 13 bytes, checksum)
  const data = Buffer.concat([Buffer.from('XML:com.adobe.xmp\0\0\0\0\0', 'latin1'), Buffer.from(XMP, 'utf8')])
  const body = Buffer.concat([Buffer.from('iTXt', 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const check = Buffer.alloc(4)
  check.writeUInt32BE(crc32(body))
  return Buffer.concat([png.subarray(0, afterHeader), length, body, check, png.subarray(afterHeader)])
}

export async function renderPostMedia(svg: string): Promise<PostMedia> {
  const ready = await prepareEmbedded(svg)
  const rendered = new Resvg(ready, { font: FONT_OPTIONS, fitTo: { mode: 'original' } }).render()
  const png = Buffer.from(rendered.asPng())
  const bytes = ready.includes(AI_MARK) ? sayAiInside(png) : png
  return {
    mime: 'image/png',
    bytes,
    width: rendered.width,
    height: rendered.height,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}
