import { withBrand } from '@mkt/db'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkVideo, readVideo, storeVideo, VIDEO_MAX_BYTES } from '../src/content/post-video.ts'
import { contentWorld, type ContentWorld } from './content-support.ts'

// A post's own video: what the platform accepts by the file's own bytes, and that it is kept once per brand.

const box = (brand: string) =>
  Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.from(brand), Buffer.alloc(12)])
const MP4 = box('isom')
const MOV = box('qt  ')
const ebml = (docType: string) =>
  Buffer.concat([
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
    Buffer.alloc(8),
    Buffer.from(docType),
    Buffer.alloc(40),
  ])
const WEBM = ebml('webm')

describe('checkVideo', () => {
  it('knows an MP4, a MOV and a WebM by their bytes', () => {
    expect(checkVideo(MP4)).toMatchObject({ mime: 'video/mp4', ext: 'mp4' })
    expect(checkVideo(MOV)).toMatchObject({ mime: 'video/quicktime', ext: 'mov' })
    expect(checkVideo(WEBM)).toMatchObject({ mime: 'video/webm', ext: 'webm' })
    expect(checkVideo(MP4).sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses a still image, an audio file and a Matroska file that only look like video containers', () => {
    for (const brand of ['heic', 'heix', 'avif', 'mif1', 'M4A ', 'M4B ', 'crx ', '3gp5'])
      expect(() => checkVideo(box(brand)), brand).toThrowError(
        expect.objectContaining({ code: 'unsupported_type' }),
      )
    expect(() => checkVideo(ebml('matroska'))).toThrowError(
      expect.objectContaining({ code: 'unsupported_type' }),
    )
  })

  it('accepts the common MP4 brands', () => {
    for (const brand of ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash'])
      expect(checkVideo(box(brand)).mime, brand).toBe('video/mp4')
  })

  it('refuses a PDF, an empty file and text, whatever they are called', () => {
    for (const bytes of [
      Buffer.from('%PDF-1.7 not a video, named x.mp4'),
      Buffer.alloc(0),
      Buffer.from('hello'),
    ])
      expect(() => checkVideo(bytes)).toThrowError(expect.objectContaining({ code: 'unsupported_type' }))
  })

  it('refuses a file one byte over 100 MB', () => {
    const big = Buffer.alloc(VIDEO_MAX_BYTES + 1)
    MP4.copy(big)
    expect(() => checkVideo(big)).toThrowError(expect.objectContaining({ code: 'too_large' }))
    const exact = Buffer.alloc(VIDEO_MAX_BYTES)
    MP4.copy(exact)
    expect(checkVideo(exact).mime).toBe('video/mp4')
  })
})

describe('storing a video', () => {
  let w: ContentWorld
  let brandId: string
  beforeAll(async () => {
    w = await contentWorld('post-video')
    brandId = (await w.approvedBrief()).brandId
  }, 120_000)
  afterAll(async () => w?.stack.close())

  it('keeps the same bytes once and gives them back', async () => {
    const a = await withBrand(w.stack.appPool, brandId, (c) => storeVideo(c, brandId, MP4, 'video/mp4'))
    const b = await withBrand(w.stack.appPool, brandId, (c) => storeVideo(c, brandId, MP4, 'video/mp4'))
    expect(b).toBe(a)
    expect(
      await w.q(`select 1 from app.post_video where brand_id = $1 and sha256 = $2`, [brandId, a]),
    ).toHaveLength(1)
    const back = await readVideo(w.stack.appPool, brandId, a)
    expect(back?.mime).toBe('video/mp4')
    expect(back?.bytes.equals(MP4)).toBe(true)
  })

  it("does not give a brand another brand's video", async () => {
    const sha = await withBrand(w.stack.appPool, brandId, (c) => storeVideo(c, brandId, WEBM, 'video/webm'))
    expect(await readVideo(w.stack.appPool, randomUUID(), sha)).toBeNull()
  })
})
