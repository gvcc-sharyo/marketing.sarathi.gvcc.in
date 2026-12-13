import sharp, { type Sharp } from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withBrand } from '@mkt/db'
import { mediaSecretOf, renderPostSvg, textWidth } from '@mkt/shared'
import {
  mediaAddress,
  prepareEmbedded,
  readMediaAddress,
  renderPostMedia,
  storePostMedia,
} from '../src/publishing/media.ts'
import { addBrand, createStack, type Stack } from './support.ts'

// The picture of a post as a platform needs it: the SVG of the template becomes a PNG (plan task 5, R165). The
// rasterizer does not read WebP and ignores the turn a phone writes into a photo, so both are handled before it.

let stack: Stack
let brandId: string
let otherBrandId: string
beforeAll(async () => {
  stack = await createStack()
  brandId = await addBrand(stack, 'media-a')
  otherBrandId = await addBrand(stack, 'media-b')
}, 120_000)
afterAll(async () => stack?.close())

const BACKGROUND = '#14213d'
const colours = { background: BACKGROUND, text: '#ffffff', accent: '#fca311' }
const words = {
  headline: 'Remove water marks in one wipe',
  subline: 'Safe on glass and steel.',
  brandName: 'Aztek',
}

async function pixels(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const at = (x: number, y: number) => {
    const i = (y * info.width + x) * 4
    return [data[i]!, data[i + 1]!, data[i + 2]!] as const
  }
  return { at, width: info.width, height: info.height }
}

const photoOf = async (
  image: Sharp,
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp',
  size: [number, number],
) => ({
  mediaType,
  base64: (await image.toBuffer()).toString('base64'),
  width: size[0],
  height: size[1],
})
const solid = (width: number, height: number, background: string) =>
  sharp({ create: { width, height, channels: 3, background } })

describe('the raster', () => {
  it('draws the same picture to the same bytes twice, and says its size and hash', async () => {
    const svg = renderPostSvg({ ...words, colours })
    const a = await renderPostMedia(svg)
    const b = await renderPostMedia(svg)
    expect(a.bytes.equals(b.bytes)).toBe(true)
    expect(a.sha256).toBe(b.sha256)
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(a.mime).toBe('image/png')
    expect(a.bytes.subarray(1, 4).toString()).toBe('PNG')
  })

  it('is 1080 by 1350 for a portrait picture and 1080 by 1080 for a square one', async () => {
    const photo = await photoOf(solid(1600, 1200, '#e07020').jpeg(), 'image/jpeg', [1600, 1200])
    const square = await renderPostMedia(renderPostSvg({ ...words, colours, photo }))
    const portrait = await renderPostMedia(renderPostSvg({ ...words, colours, photo, aspect: 'portrait' }))
    expect([square.width, square.height]).toEqual([1080, 1080])
    expect([portrait.width, portrait.height]).toEqual([1080, 1350])
    expect(portrait.bytes.length).toBeLessThan(8 * 1024 * 1024)
  })

  it('draws the headline: pixels that are not the background sit where the words are', async () => {
    const media = await renderPostMedia(renderPostSvg({ ...words, colours }))
    const { at } = await pixels(media.bytes)
    let ink = 0
    for (let y = 190; y < 270; y++) for (let x = 90; x < 700; x++) if (at(x, y)[0] > 200) ink++
    expect(ink).toBeGreaterThan(2000)
    // Where nothing is drawn it is the background.
    expect(at(1040, 500)).toEqual([0x14, 0x21, 0x3d])
  })

  it('shows a JPEG, a PNG and a WebP photo: its colour is in the photo area', async () => {
    const orange = [0xe0, 0x70, 0x20]
    for (const [type, image] of [
      ['image/jpeg', solid(1600, 1200, '#e07020').jpeg()],
      ['image/png', solid(1600, 1200, '#e07020').png()],
      ['image/webp', solid(1600, 1200, '#e07020').webp()],
    ] as const) {
      const photo = await photoOf(image, type, [1600, 1200])
      const media = await renderPostMedia(renderPostSvg({ ...words, colours, photo, layout: 'photo_band' }))
      const { at } = await pixels(media.bytes)
      const [r, g, b] = at(540, 300)
      expect([
        type,
        Math.abs(r - orange[0]!) < 14,
        Math.abs(g - orange[1]!) < 14,
        Math.abs(b - orange[2]!) < 14,
      ]).toEqual([type, true, true, true])
    }
  })

  it('turns a photo upright by the turn written in it (EXIF orientation 6) before it is drawn', async () => {
    // Stored: red on top, green below. Written turn 6 means shown turned a quarter clockwise: red on the right.
    const stored = await sharp({
      create: { width: 1200, height: 1600, channels: 3, background: '#00ff00' },
    })
      .composite([{ input: await solid(1200, 800, '#ff0000').png().toBuffer(), top: 0, left: 0 }])
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const photo = {
      mediaType: 'image/jpeg' as const,
      base64: stored.toString('base64'),
      width: 1600,
      height: 1200,
      orientation: 6,
    }
    const media = await renderPostMedia(renderPostSvg({ ...words, colours, photo, layout: 'photo_only' }))
    const { at } = await pixels(media.bytes)
    const left = at(200, 400)
    const right = at(880, 400)
    expect(left[1]).toBeGreaterThan(200) // green on the left
    expect(left[0]).toBeLessThan(60)
    expect(right[0]).toBeGreaterThan(200) // red on the right
    expect(right[1]).toBeLessThan(60)
  })

  it('leaves a JPEG or PNG with no turn exactly as it is, and makes a WebP a PNG', async () => {
    const jpeg = (await solid(40, 30, '#336699').jpeg().toBuffer()).toString('base64')
    const webp = (await solid(40, 30, '#336699').webp().toBuffer()).toString('base64')
    const svg = (type: string, data: string) => `<svg><image href="data:${type};base64,${data}"/></svg>`
    expect(await prepareEmbedded(svg('image/jpeg', jpeg))).toBe(svg('image/jpeg', jpeg))
    const converted = await prepareEmbedded(svg('image/webp', webp))
    expect(converted).toContain('href="data:image/png;base64,')
    expect(converted).not.toContain('webp')
  })

  it('keeps the transparency of a cut-out WebP', async () => {
    const cut = await sharp(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect x="200" y="50" width="200" height="800" fill="#dd2222"/></svg>',
      ),
    )
      .webp({ lossless: true })
      .toBuffer()
    const photo = {
      mediaType: 'image/webp' as const,
      base64: cut.toString('base64'),
      width: 600,
      height: 900,
      hasAlpha: true,
    }
    const media = await renderPostMedia(
      renderPostSvg({ ...words, colours, photo, layout: 'studio', background: 'light' }),
    )
    const { at } = await pixels(media.bytes)
    expect(at(540, 600)[0]).toBeGreaterThan(190) // the bottle, red
    expect(at(540, 600)[1]).toBeLessThan(80)
    expect(at(250, 600)[0]).toBeGreaterThan(200) // the panel beside it is not red
    expect(at(250, 600)[1]).toBeGreaterThan(200)
  })
})

describe('words that are wide or not in the Latin alphabet', () => {
  const wide = {
    headline: 'WWWWWWWWWWWW MMMMMMMMMM Extraordinarily long-winded headline words wrapping across lines',
    subline: 'Wide capitals MMMMMMMMMMMMMMMMMMMMMMMMMMMMM WWWWWWWWWWWWWWWWWWWWWWWWW',
    brandName: 'A Very Long Company Name Incorporated Worldwide Limited',
  }

  it('lays every line out inside the margins, by the width of the font that draws it', () => {
    for (const layout of [null, 'photo_band', 'studio', 'split', 'photo_only'] as const) {
      const photo =
        layout === null
          ? null
          : { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=', width: 800, height: 600 }
      const svg = renderPostSvg({ ...wide, colours, photo, layout })
      for (const m of svg.matchAll(
        /<text [^>]*font-size="(\d+)"[^>]*?(font-weight="(\d+)")?[^>]*>([^<]*)<\/text>/g,
      )) {
        const size = Number(m[1])
        const bold = m[0].includes('font-weight')
        const text = m[4]!.replace(/&amp;/g, '&')
        // 900 is the full width of a card; the split layout has half of it and photo_only keeps room for the name.
        expect(textWidth(text, size, bold), `${layout}: ${text}`).toBeLessThanOrEqual(900)
      }
    }
  })

  it('draws nothing in the right margin when the words are wide', async () => {
    const media = await renderPostMedia(renderPostSvg({ ...wide, colours }))
    const { at, width, height } = await pixels(media.bytes)
    for (let y = 0; y < height; y += 2)
      for (let x = width - 88; x < width; x += 2) expect(at(x, y), `${x},${y}`).toEqual([0x14, 0x21, 0x3d])
  })

  it('draws Hindi: two different Hindi words of the same length are not the same empty boxes', async () => {
    const a = await renderPostMedia(renderPostSvg({ ...words, headline: 'पानी के दाग', colours }))
    const b = await renderPostMedia(renderPostSvg({ ...words, headline: 'रंग सब बहुत', colours }))
    expect(a.sha256).not.toBe(b.sha256)
    const { at } = await pixels(a.bytes)
    let ink = 0
    for (let y = 190; y < 290; y++) for (let x = 90; x < 700; x++) if (at(x, y)[0] > 200) ink++
    expect(ink).toBeGreaterThan(1500)
  })
})

describe('the stored picture and its address', () => {
  it('keeps one picture once however many posts use it', async () => {
    const media = await renderPostMedia(renderPostSvg({ ...words, colours }))
    const first = await withBrand(stack.appPool, brandId, (c) => storePostMedia(c, brandId, media))
    const second = await withBrand(stack.appPool, brandId, (c) => storePostMedia(c, brandId, media))
    expect(first).toBe(media.sha256)
    expect(second).toBe(media.sha256)
    const rows = await stack.db.admin.query(
      'select count(*)::int as n from app.post_media where brand_id = $1',
      [brandId],
    )
    expect(rows.rows[0].n).toBe(1)
  })

  async function stored() {
    const media = await renderPostMedia(renderPostSvg({ ...words, headline: 'Served picture', colours }))
    await withBrand(stack.appPool, brandId, (c) => storePostMedia(c, brandId, media))
    return media
  }
  const secret = mediaSecretOf('test-secret-'.padEnd(48, 'x'))

  it('serves the bytes at a valid address with the right type, no session and no cookie', async () => {
    const media = await stored()
    const token = mediaAddress({
      brandId,
      sha256: media.sha256,
      expiresAt: new Date(Date.now() + 600_000),
      secret,
    })
    const reply = await stack.newClient().request('GET', `/api/v1/media/${token}`)
    expect(reply.status).toBe(200)
    expect(reply.headers.get('content-type')).toBe('image/png')
    expect(reply.headers.get('x-content-type-options')).toBe('nosniff')
    expect(reply.setCookies).toEqual([])
    const bytes = await fetch(`${stack.server.url}/api/v1/media/${token}`).then(async (r) =>
      Buffer.from(await r.arrayBuffer()),
    )
    expect(bytes.equals(media.bytes)).toBe(true)
  })

  it('is 404 for an expired, tampered, foreign or invented address, and the same 404 each time', async () => {
    const media = await stored()
    const client = stack.newClient()
    const live = new Date(Date.now() + 600_000)
    const good = mediaAddress({ brandId, sha256: media.sha256, expiresAt: live, secret })
    const cases = [
      mediaAddress({ brandId, sha256: media.sha256, expiresAt: new Date(Date.now() - 1000), secret }),
      `${good.slice(0, -2)}xx`,
      mediaAddress({
        brandId,
        sha256: media.sha256,
        expiresAt: live,
        secret: mediaSecretOf('another-secret'.padEnd(48, 'y')),
      }),
      // Another brand's name with this brand's picture: signed, but the picture is not that brand's.
      mediaAddress({ brandId: otherBrandId, sha256: media.sha256, expiresAt: live, secret }),
      'not-an-address',
    ]
    for (const token of cases) {
      const reply = await client.request('GET', `/api/v1/media/${token}`)
      expect([token.slice(0, 10), reply.status]).toEqual([token.slice(0, 10), 404])
      expect(reply.json).toMatchObject({ error: { code: 'not_found' } })
    }
    expect(readMediaAddress(good, secret, new Date(live.getTime() + 1))).toBeNull()
    expect(readMediaAddress(good, secret, new Date())).toEqual({ brandId, sha256: media.sha256 })
  })
})
