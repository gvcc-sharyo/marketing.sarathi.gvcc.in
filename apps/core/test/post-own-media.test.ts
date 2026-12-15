import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makePng } from '../../../packages/shared/test/photo-fixtures.ts'
import { contentWorld, type ContentWorld } from './content-support.ts'
import {
  approveVia,
  contentPath,
  versionsOf,
  viewerOf,
  waitingPost,
  type WaitingPost,
} from './post-support.ts'

// The owner's own picture or video for a post: one upload, a new version with the same words, checked again and
// waiting for approval; the video is served back inline (with ranges) and as a download.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('post-own-media')
}, 120_000)
afterAll(async () => w?.stack.close())

const enc = encodeURIComponent
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(2000, 7)])

const own = (
  client: ContentWorld['owner'],
  post: { brandId: string; itemId: string; versionId: string; hash: string },
  bytes: Buffer,
  over: { alt?: string | null; hash?: string; name?: string } = {},
) => {
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'x-file-name': enc(over.name ?? 'clip.mp4'),
    'x-version-id': post.versionId,
    'x-version-hash': over.hash ?? post.hash,
  }
  if (over.alt !== null) headers['x-photo-alt'] = enc(over.alt ?? 'Our bay, filmed on a phone')
  return client.request('POST', contentPath(post.brandId, `/${post.itemId}/own-media`), {
    raw: bytes,
    headers,
  })
}
const videoPath = (post: WaitingPost, versionId: string, query = '') =>
  contentPath(post.brandId, `/${post.itemId}/versions/${versionId}/post-video${query}`)

describe('using my own video', () => {
  it('makes a new version with the same words, checked again and waiting for approval', async () => {
    const post = await waitingPost(w)
    const made = await own(w.owner, post, MP4)
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    expect(made.json).toMatchObject({ number: 2, state: 'awaiting_approval', failed: [], kind: 'video' })
    const versions = await versionsOf(w, post)
    expect(versions.map((v) => [v.number, v.state])).toEqual([
      [1, 'superseded'],
      [2, 'awaiting_approval'],
    ])
    const [first, second] = versions
    expect(second!.payload.caption).toBe(first!.payload.caption)
    const visual = (second!.payload.assets as Record<string, unknown>[]).find((a) => a.role === 'visual')
    expect(visual).toMatchObject({
      media_type: 'video/mp4',
      byte_length: MP4.length,
      alt: 'Our bay, filmed on a phone',
    })
    expect((second!.provenance as { visual: Record<string, unknown> }).visual).toMatchObject({
      video: true,
      finished: true,
    })
    expect(second!.checks.filter((c) => c.kind === 'blocking' && c.passed === true)).toHaveLength(4)
    expect(
      await w.q(`select 1 from audit.log where action = 'content.post_own_video_used' and brand_id = $1`, [
        post.brandId,
      ]),
    ).toHaveLength(1)
    // And the new version can be approved.
    const approved = await approveVia(
      w,
      w.owner,
      { ...post, versionId: made.json.versionId },
      versions[1]!.hash,
    )
    expect(approved.status, JSON.stringify(approved.json)).toBe(201)
  })

  it('serves the video inline with ranges, and as a download with a plain file name', async () => {
    const post = await waitingPost(w)
    const made = await own(w.owner, post, MP4)
    const id = made.json.versionId as string
    const whole = await w.owner.request('GET', videoPath(post, id))
    expect(whole.status).toBe(200)
    expect(whole.bytes.equals(MP4)).toBe(true)
    expect(whole.headers.get('content-type')).toBe('video/mp4')
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    expect(whole.headers.get('x-content-type-options')).toBe('nosniff')
    expect(whole.headers.get('content-disposition')).toMatch(/^inline/)
    const part = await w.owner.request('GET', videoPath(post, id), { headers: { range: 'bytes=0-3' } })
    expect(part.status).toBe(206)
    expect(part.bytes.equals(MP4.subarray(0, 4))).toBe(true)
    expect(part.headers.get('content-range')).toBe(`bytes 0-3/${MP4.length}`)
    const tail = await w.owner.request('GET', videoPath(post, id), { headers: { range: 'bytes=2000-' } })
    expect(tail.status).toBe(206)
    expect(tail.bytes.length).toBe(MP4.length - 2000)
    const bad = await w.owner.request('GET', videoPath(post, id), { headers: { range: 'bytes=999999-' } })
    expect(bad.status).toBe(416)
    const file = await w.owner.request('GET', videoPath(post, id, '?download=1'))
    expect(file.status).toBe(200)
    expect(file.headers.get('content-disposition')).toMatch(/^attachment; filename="[a-z0-9-]+-v2\.mp4"$/)
  })

  it('answers not found for a version that has no video, and refuses a viewer', async () => {
    const post = await waitingPost(w)
    expect((await w.owner.request('GET', videoPath(post, post.versionId))).status).toBe(404)
    const made = await own(w.owner, post, MP4)
    const viewer = await viewerOf(w, post.brandId, 'own-media')
    expect((await viewer.request('GET', videoPath(post, made.json.versionId))).status).toBe(403)
    expect((await own(viewer, { ...post, versionId: made.json.versionId }, MP4)).status).toBe(403)
  })

  it('refuses a stale version and stores nothing', async () => {
    const post = await waitingPost(w)
    const refused = await own(w.owner, post, MP4, { hash: 'cv1:' + '0'.repeat(64) })
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('stale_hash')
    expect((await versionsOf(w, post)).map((v) => v.number)).toEqual([1])
    expect(await w.q(`select 1 from app.post_video where brand_id = $1`, [post.brandId])).toHaveLength(0)
  })

  it('refuses an approved post until its approval is taken back', async () => {
    const post = await waitingPost(w)
    expect((await approveVia(w, w.owner, post)).status).toBe(201)
    const refused = await own(w.owner, post, MP4)
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('not_editable')
  })

  it('refuses a PDF named like a video, a missing description and an empty file', async () => {
    const post = await waitingPost(w)
    const pdf = await own(w.owner, post, Buffer.from('%PDF-1.7 hello'), { name: 'x.mp4' })
    expect(pdf.status).toBe(415)
    expect(pdf.json.error.code).toBe('unsupported_type')
    expect((await own(w.owner, post, MP4, { alt: null })).status).toBe(400)
    expect((await own(w.owner, post, MP4, { alt: '   ' })).status).toBe(400)
    expect((await own(w.owner, post, Buffer.alloc(0))).status).toBe(415)
    expect((await versionsOf(w, post)).map((v) => v.number)).toEqual([1])
  })

  it('uses the same video for two posts without a second copy', async () => {
    const a = await waitingPost(w)
    const b = await waitingPost(w)
    expect((await own(w.owner, a, MP4)).status).toBe(201)
    expect((await own(w.owner, b, MP4)).status).toBe(201)
    expect(await w.q(`select 1 from app.post_video where brand_id = $1`, [a.brandId])).toHaveLength(1)
  })
})

describe('using my own picture', () => {
  const channelOf = async (post: WaitingPost) => {
    const v = (await versionsOf(w, post))[0]!
    return String(v.payload.title).split(' post: ')[0]!.toLowerCase()
  }
  const sized = async (post: WaitingPost, wrong = false) => {
    const portrait = (await channelOf(post)) === 'instagram'
    const tall = portrait !== wrong
    return makePng(1080, tall ? 1350 : 1080)
  }

  it('goes through the finished-picture path and waits for approval', async () => {
    const post = await waitingPost(w)
    const made = await own(w.owner, post, await sized(post), {
      name: 'offer.png',
      alt: 'The offer, as designed',
    })
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    expect(made.json).toMatchObject({ number: 2, state: 'awaiting_approval', kind: 'picture' })
    const second = (await versionsOf(w, post))[1]!
    expect((second.provenance as { visual: Record<string, unknown> }).visual).toMatchObject({
      finished: true,
    })
    // The same picture again is used from the library, not refused as a duplicate.
    const again = await waitingPost(w)
    const bytes = await sized(again)
    expect((await own(w.owner, again, bytes)).status).toBe(201)
  })

  it('refuses a picture of the wrong shape and says which shape is wanted', async () => {
    const post = await waitingPost(w)
    const refused = await own(w.owner, post, await sized(post, true), { name: 'x.png' })
    expect(refused.status).toBe(422)
    expect(refused.json.error.code).toBe('wrong_shape')
    expect(refused.json.error.message).toMatch(/1080 by 1[03][58]0/)
    expect((await versionsOf(w, post)).map((v) => v.number)).toEqual([1])
  })
})
