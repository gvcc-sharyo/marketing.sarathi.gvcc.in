import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeJpeg } from '../../../packages/shared/test/photo-fixtures.ts'
import { contentWorld, type ContentWorld } from './content-support.ts'
import { contentPath, viewerOf, waitingPost } from './post-support.ts'

// The Content library: the owner's own pictures and videos as one list, added with a rights tick, with where each is used.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('content-files')
}, 120_000)
afterAll(async () => w?.stack.close())

const enc = encodeURIComponent
const base = (brandId: string) => `/api/v1/brands/${brandId}/content-files`
const MP4 = (fill: number) =>
  Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(2000, fill)])

const add = (
  client: { request: ContentWorld['owner']['request'] },
  brandId: string,
  bytes: Buffer,
  over: { name?: string; rights?: boolean } = {},
) =>
  client.request('POST', base(brandId), {
    raw: bytes,
    headers: {
      'content-type': 'application/octet-stream',
      'x-file-name': enc(over.name ?? 'tomato-box.jpg'),
      ...(over.rights === false ? {} : { 'x-rights-confirmed': 'yes' }),
    },
  })

describe('adding files', () => {
  it('keeps a picture and a video, tells which is which by their bytes, and lists both', async () => {
    const { brandId } = await w.fresh({ team: true })
    const picture = await add(w.owner, brandId, makeJpeg(900, 700), { name: 'tomato-box.jpg' })
    expect(picture.status, JSON.stringify(picture.json)).toBe(201)
    expect(picture.json.file).toMatchObject({
      kind: 'picture',
      title: 'tomato-box.jpg',
      mime: 'image/jpeg',
      width: 900,
      height: 700,
      usedIn: 0,
      rightsConfirmed: true,
    })
    const video = await add(w.owner, brandId, MP4(1), { name: 'farm-morning.mp4' })
    expect(video.status, JSON.stringify(video.json)).toBe(201)
    expect(video.json.file).toMatchObject({
      kind: 'video',
      title: 'farm-morning.mp4',
      mime: 'video/mp4',
      rightsConfirmed: true,
    })
    expect(video.json.file.id).toMatch(/^[0-9a-f]{64}$/)
    const listed = await w.owner.request('GET', base(brandId))
    expect(listed.status).toBe(200)
    expect(listed.json.files.map((f: { title: string }) => f.title).sort()).toEqual([
      'farm-morning.mp4',
      'tomato-box.jpg',
    ])
    expect(listed.json.limits).toMatchObject({ pictureMaxBytes: 3_145_728, videoMaxBytes: 104_857_600 })
    expect(JSON.stringify(listed.json)).not.toContain('"bytes"')
    expect(
      await w.q(`select 1 from audit.log where action = 'content_file.added' and brand_id = $1`, [brandId]),
    ).toHaveLength(2)
  })

  it('refuses a file without the rights tick, and keeps nothing', async () => {
    const { brandId } = await w.fresh({ team: true })
    const refused = await add(w.owner, brandId, makeJpeg(), { rights: false })
    expect(refused.status).toBe(400)
    expect(refused.json.error.code).toBe('rights_not_confirmed')
    expect((await add(w.owner, brandId, MP4(2), { rights: false })).status).toBe(400)
    expect((await w.owner.request('GET', base(brandId))).json.files).toEqual([])
    expect(await w.q('select 1 from app.post_video where brand_id = $1', [brandId])).toHaveLength(0)
  })

  it('believes the bytes: a text file called photo.jpg is refused with the types it takes', async () => {
    const { brandId } = await w.fresh({ team: true })
    const refused = await add(w.owner, brandId, Buffer.from('not a picture at all'), { name: 'photo.jpg' })
    expect(refused.status).toBe(415)
    expect(refused.json.error.code).toBe('unsupported_type')
  })

  it('says a file is a duplicate rather than keeping it twice, and takes a removed video back', async () => {
    const { brandId } = await w.fresh({ team: true })
    const first = await add(w.owner, brandId, MP4(3), { name: 'a.mp4' })
    expect(first.status).toBe(201)
    const again = await add(w.owner, brandId, MP4(3), { name: 'b.mp4' })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('duplicate_file')
    const id = first.json.file.id
    expect((await w.owner.request('POST', `${base(brandId)}/${id}/remove`, { body: {} })).status).toBe(200)
    expect((await w.owner.request('GET', base(brandId))).json.files).toEqual([])
    const back = await add(w.owner, brandId, MP4(3), { name: 'b.mp4' })
    expect(back.status).toBe(201)
    expect(back.json.file.title).toBe('b.mp4')
  })

  it('holds at most 30 videos', async () => {
    const { brandId } = await w.fresh({ team: true })
    for (let i = 0; i < 30; i += 1) expect((await add(w.owner, brandId, MP4(10 + i))).status).toBe(201)
    const over = await add(w.owner, brandId, MP4(99))
    expect(over.status).toBe(409)
    expect(over.json.error.code).toBe('library_full')
  }, 120_000)
})

describe('removing and serving', () => {
  it('removes a picture and a video, each audited; the file is no longer listed', async () => {
    const { brandId } = await w.fresh({ team: true })
    const pic = (await add(w.owner, brandId, makeJpeg())).json.file.id
    const vid = (await add(w.owner, brandId, MP4(4))).json.file.id
    for (const id of [pic, vid])
      expect((await w.owner.request('POST', `${base(brandId)}/${id}/remove`, { body: {} })).status).toBe(200)
    expect((await w.owner.request('GET', base(brandId))).json.files).toEqual([])
    expect(
      await w.q(
        `select 1 from audit.log where action in ('photo.retired','content_file.removed') and brand_id = $1`,
        [brandId],
      ),
    ).toHaveLength(2)
    expect((await w.owner.request('POST', `${base(brandId)}/not-an-id/remove`, { body: {} })).status).toBe(
      400,
    )
  })

  it('serves a picture whole and a video in ranges, safely', async () => {
    const { brandId } = await w.fresh({ team: true })
    const pic = (await add(w.owner, brandId, makeJpeg(900, 700))).json.file.id
    const vid = (await add(w.owner, brandId, MP4(5))).json.file.id
    const picture = await w.owner.request('GET', `${base(brandId)}/${pic}/file`)
    expect(picture.status).toBe(200)
    expect(picture.headers.get('content-type')).toBe('image/jpeg')
    expect(picture.headers.get('x-content-type-options')).toBe('nosniff')
    const whole = await w.owner.request('GET', `${base(brandId)}/${vid}/file`)
    expect(whole.status).toBe(200)
    expect(whole.headers.get('content-type')).toBe('video/mp4')
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    const part = await w.owner.request('GET', `${base(brandId)}/${vid}/file`, {
      headers: { range: 'bytes=0-9' },
    })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 0-9/${MP4(5).length}`)
    const download = await w.owner.request('GET', `${base(brandId)}/${vid}/file?download=1`)
    expect(download.headers.get('content-disposition')).toMatch(/^attachment; filename="[^"]+\.mp4"$/)
  })
})

describe('who may do what', () => {
  it('lets the owner and a brand admin add, an approver only look, a viewer nothing', async () => {
    const { brandId } = await w.fresh({ team: true })
    expect((await add(w.admin, brandId, makeJpeg())).status).toBe(201)
    expect((await add(w.approver, brandId, makeJpeg(801, 600))).status).toBe(403)
    expect((await w.approver.request('GET', base(brandId))).status).toBe(200)
    const viewer = await viewerOf(w, brandId, 'content-files')
    expect((await viewer.request('GET', base(brandId))).status).toBe(200)
    expect((await add(viewer, brandId, makeJpeg(802, 600))).status).toBe(403)
  })

  it('never shows or serves one brand the files of another', async () => {
    const a = await w.fresh({ team: true })
    const b = await w.fresh({ team: true })
    const pic = (await add(w.owner, a.brandId, makeJpeg())).json.file.id
    const vid = (await add(w.owner, a.brandId, MP4(6))).json.file.id
    expect((await w.owner.request('GET', base(b.brandId))).json.files).toEqual([])
    for (const id of [pic, vid]) {
      expect((await w.owner.request('GET', `${base(b.brandId)}/${id}/file`)).status).toBe(404)
      expect((await w.owner.request('POST', `${base(b.brandId)}/${id}/remove`, { body: {} })).status).toBe(
        404,
      )
    }
  })
})

describe('where a file is used', () => {
  it('counts the posts that use a video, and lists a video that came in through a post', async () => {
    const post = await waitingPost(w)
    const made = await w.owner.request('POST', contentPath(post.brandId, `/${post.itemId}/own-media`), {
      raw: MP4(7),
      headers: {
        'content-type': 'application/octet-stream',
        'x-file-name': enc('clip.mp4'),
        'x-version-id': post.versionId,
        'x-version-hash': post.hash,
        'x-photo-alt': enc('Our bay, filmed on a phone'),
      },
    })
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    const listed = await w.owner.request('GET', base(post.brandId))
    expect(listed.json.files).toHaveLength(1)
    expect(listed.json.files[0]).toMatchObject({
      kind: 'video',
      title: 'Video added to a post',
      usedIn: 1,
      rightsConfirmed: false,
    })
    // Adding the same video on purpose names it and records the tick; it is still used by that one post.
    const named = await add(w.owner, post.brandId, MP4(7), { name: 'bay.mp4' })
    expect(named.status).toBe(201)
    expect(named.json.file).toMatchObject({ title: 'bay.mp4', usedIn: 1, rightsConfirmed: true })
  })
})
