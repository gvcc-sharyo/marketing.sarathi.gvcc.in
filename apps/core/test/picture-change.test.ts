import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeJpeg, makePng } from '../../../packages/shared/test/photo-fixtures.ts'
import { registerSocialPostChangeHandler } from '../src/content/post-change.ts'
import { COPYWRITER, DIRECTOR, contentWorld, reviewed, variant, written } from './content-support.ts'
import type { ContentWorld } from './content-support.ts'
import { contentPath, versionsOf, viewerOf, waitingPost, type WaitingPost } from './post-support.ts'

// "Ask for changes" about the picture (R130 to R136): the writer may return a background and a layout from fixed lists,
// code draws the picture from them; a finished picture is never dropped; "Use this version again" copies an older one.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('picture-change')
  registerSocialPostChangeHandler(w.stack.changeHandlers, w.jobs)
}, 120_000)
afterAll(async () => w?.stack.close())

const enc = encodeURIComponent

async function addPhoto(brandId: string, subject: string): Promise<string> {
  const bytes = makeJpeg(800 + Math.floor(Math.random() * 400), 600, { comment: subject + Math.random() })
  const made = await w.q(
    `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
     values ($1, 'active', $2, $3, 'image/jpeg', 800, 600, $4, 'p', $5, $6, 'uploaded') returning id`,
    [
      brandId,
      bytes,
      bytes.length,
      createHash('sha256').update(bytes).digest('hex'),
      `A photo of ${subject}`,
      subject,
    ],
  )
  return made[0].id as string
}

const svgOf = async (brandId: string, versionId: string): Promise<string> => {
  const row = (await w.q('select provenance from app.content_version where id = $1', [versionId]))[0]
  return (
    await w.q('select svg from app.post_picture where brand_id = $1 and sha256 = $2', [
      brandId,
      row.provenance.pictureSha256,
    ])
  )[0].svg as string
}

const current = async (post: { itemId: string }) =>
  (
    await w.q(
      `select v.id, v.hash, v.number, v.provenance, v.payload_canonical, s.state from app.content_item i
         join app.content_version v on v.id = i.current_version_id
         join app.content_version_state s on s.content_version_id = v.id where i.id = $1`,
      [post.itemId],
    )
  )[0]

const askFor = (post: WaitingPost, versionId: string, comment: string, client = w.owner) =>
  client.request('POST', contentPath(post.brandId, `/${post.itemId}/versions/${versionId}/changes`), {
    body: { comment },
  })

// The writer and the director answer the post's slot after a change request.
async function answer(post: WaitingPost, ...variants: ReturnType<typeof variant>[]): Promise<void> {
  const slot = (await w.slots(post.brandId))[0]!
  await w.reply(slot.job_id!, COPYWRITER, written(...variants))
  await w.reply((await w.slots(post.brandId))[0]!.job_id!, DIRECTOR, reviewed(variants.length, 0))
}

const VIEW = { background: 'navy', layout: 'split' } as const
const both = (post: WaitingPost, caption: string, change: unknown) => [
  variant([post.factId], { caption, visualChange: change as never }),
  variant([post.factId], { caption: `${caption} (other)`, visualChange: change as never }),
]

describe('a comment about the picture of a plain post', () => {
  it('draws the picture from the fixed lists, keeps the choices through a words-only change, and marks the new version', async () => {
    const post = await waitingPost(w)
    await addPhoto(post.brandId, 'Open since 2019')
    expect(
      (await askFor(post, post.versionId, 'Background and bottle are both white. Change the layout.')).status,
    ).toBe(201)
    await answer(post, ...both(post, 'Open since 2019, still coating with care.', VIEW))

    const v2 = await current(post)
    expect(v2.number).toBe(2)
    expect(v2.provenance.visual).toMatchObject({ background: 'navy', layout: 'split', photo: true })
    const svg = await svgOf(post.brandId, v2.id)
    expect(svg).toContain('fill="#0b1d3a"')
    expect(svg).toContain('<rect x="0" y="0" width="540"')

    // The newest version says it came after the comment, in the inbox list and on Today; v1 carries the comment.
    const list = (await w.owner.request('GET', contentPath(post.brandId, ''))).json.items as {
      id: string
      afterComment: boolean
    }[]
    expect(list.find((i) => i.id === post.itemId)?.afterComment).toBe(true)
    const today = (await w.owner.request('GET', `/api/v1/brands/${post.brandId}/content/today`)).json
    const card = (today.cards as { itemId: string; afterComment: boolean }[]).find(
      (c) => c.itemId === post.itemId,
    )
    expect(card?.afterComment).toBe(true)
    const versions = (await w.owner.request('GET', contentPath(post.brandId, `/${post.itemId}`))).json
      .versions
    expect(versions[0].changeRequest).toMatchObject({
      comment: 'Background and bottle are both white. Change the layout.',
    })
    expect(versions[1].changeRequest).toBeNull()

    // A change of words only keeps what the comment did not touch.
    await askFor(post, v2.id, 'Shorter please.')
    await answer(post, ...both(post, 'Open since 2019.', null))
    const v3 = await current(post)
    expect(v3.number).toBe(3)
    expect(v3.provenance.visual).toMatchObject({ background: 'navy', layout: 'split' })
    expect(await svgOf(post.brandId, v3.id)).toContain('<rect x="0" y="0" width="540"')
  })

  it('refuses a reply whose picture choice is not on the lists, and never draws free text', async () => {
    const post = await waitingPost(w)
    await askFor(post, post.versionId, 'Change the layout.')
    const slot = (await w.slots(post.brandId))[0]!
    for (const bad of [
      { background: 'red"/><script>', layout: null },
      { background: null, layout: 'whatever I like' },
      { background: null, layout: null, extra: 1 },
    ])
      await expect(
        w.reply(slot.job_id!, COPYWRITER, written(...both(post, 'x one', bad))),
      ).rejects.toMatchObject({ status: 422, code: 'result_invalid' })
    expect((await current(post)).number).toBe(1)
  })

  it('draws a text card on the chosen background when there is no photo for a layout that needs one', async () => {
    const post = await waitingPost(w)
    await askFor(post, post.versionId, 'Make the background light.')
    await answer(post, ...both(post, 'Lighter now.', { background: 'light', layout: 'studio' }))
    const v2 = await current(post)
    expect(v2.provenance.visual).toMatchObject({ background: 'light', layout: 'studio', photo: false })
    const svg = await svgOf(post.brandId, v2.id)
    expect(svg).toContain('fill="#f8f6f1"')
    expect(svg).not.toContain('<image')
  })
})

async function finishedPostOf(): Promise<WaitingPost & { pictureId: string }> {
  const post = await waitingPost(w)
  const made = await w.owner.request('POST', `/api/v1/brands/${post.brandId}/photos`, {
    raw: makePng(1080 + Math.floor(Math.random() * 500), 1350),
    headers: {
      'content-type': 'image/png',
      'x-file-name': enc('post.png'),
      'x-photo-kind': 'finished',
      'x-photo-alt': enc('Diwali offer: 20 percent off a ceramic coating'),
    },
  })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  const pictureId = made.json.photo.id as string
  const used = await w.owner.request(
    'POST',
    contentPath(post.brandId, `/${post.itemId}/post-finished-picture`),
    {
      body: { versionId: post.versionId, hash: post.hash, photoId: pictureId },
    },
  )
  expect(used.status, JSON.stringify(used.json)).toBe(201)
  const now = await current(post)
  return { ...post, versionId: now.id, hash: now.hash, pictureId }
}

const platform = (
  client: ContentWorld['owner'],
  post: { brandId: string; itemId: string; versionId: string; hash: string },
  over: Record<string, unknown> = {},
) =>
  client.request('POST', contentPath(post.brandId, `/${post.itemId}/post-platform-picture`), {
    body: { versionId: post.versionId, hash: post.hash, ...over },
  })

describe('a comment about the picture of a post on a finished picture', () => {
  it('keeps the finished picture, says what was asked, and applies it only when the owner chooses the platform picture', async () => {
    const post = await finishedPostOf()
    const before = await current(post)
    await askFor(post, post.versionId, 'Change the layout.')
    await answer(post, ...both(post, 'Open since 2019, kept.', { background: 'light', layout: 'studio' }))

    const kept = await current(post)
    expect(kept.number).toBe(3)
    // The owner's picture is the same picture, and the words of the owner's description are kept for the checks.
    expect(kept.provenance.pictureSha256).toBe(before.provenance.pictureSha256)
    expect(kept.provenance.visual).toMatchObject({
      finished: true,
      finishedKept: true,
      finishedId: post.pictureId,
      asked: { background: 'light', layout: 'studio' },
    })
    expect(JSON.parse(kept.payload_canonical).assets[0].alt).toBe(
      'Diwali offer: 20 percent off a ceramic coating',
    )
    expect(kept.state).toBe('awaiting_approval')
    expect(await svgOf(post.brandId, kept.id)).not.toMatch(/<text/)

    // The choice: the platform's own picture with what the comment asked.
    expect((await platform(w.owner, { ...post, versionId: kept.id, hash: 'sha256:old' })).status).toBe(409)
    const viewer = await viewerOf(w, post.brandId, 'platform-picture')
    expect((await platform(viewer, { ...post, versionId: kept.id, hash: kept.hash })).status).toBe(403)
    const done = await platform(w.owner, { ...post, versionId: kept.id, hash: kept.hash })
    expect(done.status, JSON.stringify(done.json)).toBe(201)
    expect(done.json).toMatchObject({ number: 4, state: 'awaiting_approval' })
    const plain = await current(post)
    expect(plain.provenance.visual.finished).toBeUndefined()
    expect(plain.provenance.visual).toMatchObject({ background: 'light', layout: 'studio' })
    expect(plain.provenance.edited).toMatchObject({ fromVersionId: kept.id, what: 'platform_picture' })
    expect(await svgOf(post.brandId, plain.id)).toContain('fill="#f8f6f1"')
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'content.post_platform_picture_used'`,
      [post.brandId],
    )
    expect(audit).toHaveLength(1)
    expect(audit[0].detail).toMatchObject({ background: 'light', layout: 'studio', fromVersionId: kept.id })
    // A post that is no longer on a finished picture cannot do it again.
    const again = await platform(w.owner, { ...post, versionId: plain.id, hash: plain.hash })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('not_finished')
  })

  it('keeps the finished picture on a comment about the words too, and the person may choose values from the lists', async () => {
    const post = await finishedPostOf()
    await askFor(post, post.versionId, 'Shorter caption.')
    await answer(post, ...both(post, 'Short.', null))
    const kept = await current(post)
    expect(kept.provenance.visual).toMatchObject({ finished: true, finishedKept: true })
    expect(kept.provenance.visual.asked).toBeUndefined()
    const bad = await platform(
      w.owner,
      { ...post, versionId: kept.id, hash: kept.hash },
      { layout: 'free text' },
    )
    expect(bad.status).toBe(400)
    const done = await platform(
      w.owner,
      { ...post, versionId: kept.id, hash: kept.hash },
      { background: 'accent' },
    )
    expect(done.status).toBe(201)
    expect((await current(post)).provenance.visual).toMatchObject({ background: 'accent' })
  })
})

const reuse = (
  client: ContentWorld['owner'],
  post: { brandId: string; itemId: string },
  body: Record<string, unknown>,
) => client.request('POST', contentPath(post.brandId, `/${post.itemId}/post-reuse`), { body })

describe('use this version again', () => {
  it('copies an older version as the next one, checks it again, and approves nothing', async () => {
    const post = await waitingPost(w)
    await askFor(post, post.versionId, 'Another angle.')
    await answer(post, ...both(post, 'A completely different angle.', null))
    const newest = await current(post)
    expect(newest.number).toBe(2)

    const viewer = await viewerOf(w, post.brandId, 'reuse')
    expect(
      (await reuse(viewer, post, { versionId: newest.id, hash: newest.hash, fromVersionId: post.versionId }))
        .status,
    ).toBe(403)
    expect(
      (
        await reuse(w.owner, post, {
          versionId: newest.id,
          hash: 'sha256:old',
          fromVersionId: post.versionId,
        })
      ).status,
    ).toBe(409)
    const same = await reuse(w.owner, post, {
      versionId: newest.id,
      hash: newest.hash,
      fromVersionId: newest.id,
    })
    expect(same.json.error.code).toBe('already_newest')

    const done = await reuse(w.owner, post, {
      versionId: newest.id,
      hash: newest.hash,
      fromVersionId: post.versionId,
    })
    expect(done.status, JSON.stringify(done.json)).toBe(201)
    expect(done.json).toMatchObject({ number: 3, state: 'awaiting_approval', failed: [] })
    const versions = await versionsOf(w, post)
    const first = versions[0]!
    const third = versions[2]!
    expect(third.payload.caption).toBe(first.payload.caption)
    expect(third.hash).not.toBe(newest.hash)
    expect(versions[1]!.state).toBe('superseded')
    expect(third.checks.filter((c) => c.kind === 'blocking').length).toBeGreaterThan(0)
    const row = await current(post)
    expect(row.provenance.edited).toMatchObject({ fromVersionId: post.versionId, what: 'reuse', number: 1 })
    expect(await w.q(`select 1 from app.approval where content_version_id = $1`, [third.id])).toHaveLength(0)
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'content.post_version_reused'`,
      [post.brandId],
    )
    expect(audit[0].detail).toMatchObject({ fromVersionId: post.versionId, supersededVersionId: newest.id })
    // An older version that is not waiting any more cannot be approved: only the newest hash can.
    const old = await w.owner.request(
      'POST',
      contentPath(post.brandId, `/${post.itemId}/versions/${newest.id}/approve`),
      { body: { hash: newest.hash, hash_scheme: 'cv1' } },
    )
    expect(old.status).toBe(409)
  })

  it('cannot be done once the newest version is decided', async () => {
    const post = await waitingPost(w)
    await askFor(post, post.versionId, 'Another angle.')
    await answer(post, ...both(post, 'Again different.', null))
    const newest = await current(post)
    const approved = await w.owner.request(
      'POST',
      contentPath(post.brandId, `/${post.itemId}/versions/${newest.id}/approve`),
      { body: { hash: newest.hash, hash_scheme: 'cv1' } },
    )
    expect(approved.status).toBe(201)
    const refused = await reuse(w.owner, post, {
      versionId: newest.id,
      hash: newest.hash,
      fromVersionId: post.versionId,
    })
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('not_editable')
  })
})

describe('the picture of a version', () => {
  it('is kept by the browser and checked by its hash, so a heavy picture is not sent again', async () => {
    const post = await waitingPost(w)
    const address = contentPath(post.brandId, `/${post.itemId}/versions/${post.versionId}/picture`)
    const first = await w.owner.request('GET', address)
    expect(first.status).toBe(200)
    const etag = first.headers.get('etag')!
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/)
    expect(first.headers.get('cache-control')).toBe('private, max-age=86400, immutable')
    expect(first.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    const again = await w.owner.request('GET', address, { headers: { 'if-none-match': etag } })
    expect(again.status).toBe(304)
  })
})

describe("a comment on a post with the owner's own video", () => {
  it('keeps the video (R131 for video too): the words change, the video and its description stay', async () => {
    const post = await waitingPost(w)
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(3000, 5)])
    const made = await w.owner.request('POST', contentPath(post.brandId, `/${post.itemId}/own-media`), {
      raw: mp4,
      headers: {
        'content-type': 'application/octet-stream',
        'x-file-name': enc('bay.mp4'),
        'x-photo-alt': enc('Our bay, filmed on a phone'),
        'x-version-id': post.versionId,
        'x-version-hash': post.hash,
      },
    })
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    const withVideo = await current(post)
    await askFor(post, withVideo.id, 'Shorter caption please.')
    await answer(post, ...both(post, 'Short and kept.', null))
    const kept = await current(post)
    expect(kept.number).toBe(3)
    expect(kept.state).toBe('awaiting_approval')
    expect(kept.provenance.visual).toMatchObject({ video: true, finished: true, finishedKept: true })
    expect(kept.provenance.visual.videoSha256).toBe(withVideo.provenance.visual.videoSha256)
    expect(kept.provenance.pictureSha256).toBeUndefined()
    const visual = JSON.parse(kept.payload_canonical).assets.find(
      (a: { role: string }) => a.role === 'visual',
    )
    expect(visual).toMatchObject({
      media_type: 'video/mp4',
      alt: 'Our bay, filmed on a phone',
      byte_length: mp4.length,
    })
    const file = await w.owner.request(
      'GET',
      contentPath(post.brandId, `/${post.itemId}/versions/${kept.id}/post-video`),
    )
    expect(file.status).toBe(200)
    expect(file.bytes.equals(mp4)).toBe(true)
  })
})
