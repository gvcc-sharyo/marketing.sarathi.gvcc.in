import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeJpeg, makePng } from '../../../packages/shared/test/photo-fixtures.ts'
import { contentWorld, type ContentWorld } from './content-support.ts'
import { approveVia, contentPath, editVia, waitingPost, CLEAN, type WaitingPost } from './post-support.ts'

// A finished picture: made elsewhere (in Canva, say) with its words already in it, used for a post exactly as it is.
// It lives in the brand's library as a kind of its own, and the platform draws nothing over it.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('finished-picture')
}, 120_000)
afterAll(async () => w?.stack.close())

const enc = encodeURIComponent
const base = (brandId: string) => `/api/v1/brands/${brandId}/photos`

async function upload(
  client: ContentWorld['owner'],
  brandId: string,
  bytes: Buffer,
  words: { kind?: 'finished' | 'photo'; subject?: string | null; alt?: string | null } = {},
) {
  const headers: Record<string, string> = {
    'content-type': 'image/png',
    'x-file-name': enc('post.png'),
    'x-photo-kind': words.kind ?? 'finished',
  }
  if (words.subject !== null && words.subject !== undefined) headers['x-photo-subject'] = enc(words.subject)
  if (words.alt !== null)
    headers['x-photo-alt'] = enc(words.alt ?? 'Diwali offer: 20 percent off a ceramic coating')
  return client.request('POST', base(brandId), { raw: bytes, headers })
}

// A finished picture as a Canva export would be: 1080 by 1350 with a software note in it (cut out when it is kept).
// A different `n` makes a different picture (another width), since a picture is held once.
const canva = (n = 0): Buffer =>
  makePng(1080 + n, 1350, [{ type: 'tEXt', data: Buffer.from('Software\0Canva') }])

async function finishedPost(): Promise<WaitingPost & { pictureId: string }> {
  const post = await waitingPost(w)
  const made = await upload(w.owner, post.brandId, canva(Math.floor(Math.random() * 1000)))
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  return { ...post, pictureId: made.json.photo.id as string }
}

const use = (
  client: ContentWorld['owner'],
  post: { brandId: string; itemId: string; versionId: string; hash: string },
  photoId: string,
  over: Record<string, unknown> = {},
) =>
  client.request('POST', contentPath(post.brandId, `/${post.itemId}/post-finished-picture`), {
    body: { versionId: post.versionId, hash: post.hash, photoId, ...over },
  })

const versionRow = async (versionId: string) =>
  (
    await w.q('select hash, provenance, payload_canonical from app.content_version where id = $1', [
      versionId,
    ])
  )[0]

describe('a finished picture in the library', () => {
  it('is added as its own kind with a description and no product, listed apart and served back', async () => {
    const { brandId } = await w.fresh({ team: true })
    const made = await upload(w.owner, brandId, canva(), { subject: null })
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    expect(made.json.photo).toMatchObject({
      kind: 'finished',
      status: 'active',
      subject: '',
      alt: 'Diwali offer: 20 percent off a ceramic coating',
      width: 1080,
      height: 1350,
    })
    const listed = (await w.owner.request('GET', base(brandId))).json
    expect(listed.photos.map((p: { kind: string }) => p.kind)).toEqual(['finished'])
    expect(listed.limits).toMatchObject({ live: 0, finished: 1 })
    const file = await w.owner.request('GET', `${base(brandId)}/${made.json.photo.id}/file`)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    const audit = await w.q(`select detail from audit.log where brand_id = $1 and action = 'photo.added'`, [
      brandId,
    ])
    expect(audit[0].detail).toMatchObject({ kind: 'finished' })
  })

  it('needs its description, may name the post it is for, and strips metadata like a photo', async () => {
    const { brandId } = await w.fresh({ team: true })
    const none = await upload(w.owner, brandId, canva(), { alt: '' })
    expect(none.status).toBe(400)
    const named = await upload(w.owner, brandId, canva(7), { subject: 'The Diwali offer post' })
    expect(named.status).toBe(201)
    expect(named.json.photo.subject).toBe('The Diwali offer post')
    const stored = await w.q('select bytes from app.brand_photo where id = $1', [named.json.photo.id])
    expect((stored[0].bytes as Buffer).includes(Buffer.from('Canva'))).toBe(false)
    // A photo still needs its product.
    const photo = await upload(w.owner, brandId, makeJpeg(900, 700), { kind: 'photo', subject: null })
    expect(photo.status).toBe(400)
  })

  it('takes up to 3 MB for a finished picture, but a photo stays at 1.5 MB', async () => {
    const { brandId } = await w.fresh({ team: true })
    const big = makePng(1080, 1350, [{ type: 'tEXt', data: Buffer.alloc(2_000_000, 0x61) }])
    expect(big.length).toBeGreaterThan(1_600_000)
    const finished = await upload(w.owner, brandId, big)
    expect(finished.status, JSON.stringify(finished.json)).toBe(201)
    const asPhoto = await upload(w.owner, brandId, big, { kind: 'photo', subject: 'Degreaser' })
    expect(asPhoto.status).toBe(413)
    expect(asPhoto.json.error.message).toContain('1.5 MB')
    const huge = makePng(1080, 1350, [{ type: 'tEXt', data: Buffer.alloc(3_200_000, 0x61) }])
    const refused = await upload(w.owner, brandId, huge)
    expect(refused.status).toBe(413)
    expect(refused.json.error.message).toContain('3 MB')
  })

  it('is never offered to the copywriter and never used as a photo', async () => {
    const post = await finishedPost()
    const { activePhotos } = await import('../src/photos/library.ts')
    const { withBrand } = await import('@mkt/db')
    const photos = await withBrand(w.stack.appPool, post.brandId, (c) => activePhotos(c, post.brandId))
    expect(photos).toEqual([])
    const replaced = await w.owner.request('POST', contentPath(post.brandId, `/${post.itemId}/post-photo`), {
      body: { versionId: post.versionId, hash: post.hash, photoId: post.pictureId },
    })
    expect(replaced.status).toBe(409)
    expect(replaced.json.error.code).toBe('photo_not_available')
  })
})

describe('using a finished picture for a post', () => {
  it('makes a new version drawn full frame with nothing over it, the words untouched, and says so in the provenance', async () => {
    const post = await finishedPost()
    const done = await use(w.approver, post, post.pictureId)
    expect(done.status, JSON.stringify(done.json)).toBe(201)
    expect(done.json).toMatchObject({ number: 2, state: 'awaiting_approval', failed: [] })
    const newer = await versionRow(done.json.versionId)
    expect(newer.hash).not.toBe(post.hash)
    const before = JSON.parse((await versionRow(post.versionId)).payload_canonical)
    const payload = JSON.parse(newer.payload_canonical)
    for (const key of ['caption', 'hashtags', 'call_to_action', 'title', 'body', 'fact_refs'])
      expect(payload[key], key).toEqual(before[key])
    expect(payload.assets[0].alt).toBe('Diwali offer: 20 percent off a ceramic coating')
    expect(newer.provenance.visual).toMatchObject({
      photo: false,
      finished: true,
      finishedId: post.pictureId,
      aspect: 'portrait',
    })
    expect(newer.provenance.visual.photoWarning).toBeUndefined()
    expect(newer.provenance.edited).toMatchObject({ fromVersionId: post.versionId, what: 'finished_picture' })
    const picture = await w.owner.request(
      'GET',
      contentPath(post.brandId, `/${post.itemId}/versions/${done.json.versionId}/picture`),
    )
    expect(picture.status).toBe(200)
    expect(picture.text).toContain('data:image/png;base64,')
    expect(picture.text).toContain('width="1080" height="1350"')
    expect(picture.text).not.toMatch(/<text|linearGradient|<rect /)
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'content.post_finished_picture_used'`,
      [post.brandId],
    )
    expect(audit).toHaveLength(1)
    expect(audit[0].detail).toMatchObject({ photoId: post.pictureId, fromVersionId: post.versionId })
  })

  it('invalidates an approval: only the new hash can be approved, and undo brings the post back to waiting', async () => {
    const post = await finishedPost()
    const done = await use(w.owner, post, post.pictureId)
    expect((await approveVia(w, w.owner, post)).status).toBe(409)
    const newer = await versionRow(done.json.versionId)
    const approved = await w.owner.request(
      'POST',
      contentPath(post.brandId, `/${post.itemId}/versions/${done.json.versionId}/approve`),
      { body: { hash: newer.hash, hash_scheme: 'cv1' } },
    )
    expect(approved.status, JSON.stringify(approved.json)).toBe(201)
    const undone = await w.owner.request(
      'POST',
      contentPath(post.brandId, `/${post.itemId}/versions/${done.json.versionId}/undo`),
      { body: {} },
    )
    expect(undone.status, JSON.stringify(undone.json)).toBe(201)
    expect(undone.json.state).toBe('awaiting_approval')
    const again = await versionRow(undone.json.versionId)
    expect(again.provenance.visual).toMatchObject({ finished: true, finishedId: post.pictureId })
    expect(again.provenance.pictureSha256).toBe(newer.provenance.pictureSha256)
  })

  it('refuses a stale version, a photo, a retired or foreign picture and a post already decided', async () => {
    const post = await finishedPost()
    expect((await use(w.owner, post, post.pictureId, { hash: 'cv1:nope' })).status).toBe(409)
    const photo = await upload(w.owner, post.brandId, makeJpeg(900, 700, { comment: 'p' }), {
      kind: 'photo',
      subject: 'Degreaser',
    })
    const asFinished = await use(w.owner, post, photo.json.photo.id)
    expect(asFinished.status).toBe(409)
    expect(asFinished.json.error.code).toBe('photo_not_available')
    const other = await finishedPost()
    const foreign = await use(w.owner, post, other.pictureId)
    expect(foreign.status).toBe(409)
    expect(foreign.json.error.code).toBe('photo_not_available')
    await w.owner.request('POST', `${base(post.brandId)}/${post.pictureId}/retire`, { body: {} })
    expect((await use(w.owner, post, post.pictureId)).json.error.code).toBe('photo_not_available')
    const fresh = await upload(w.owner, post.brandId, canva(33))
    expect((await approveVia(w, w.owner, post)).status).toBe(201)
    const decided = await use(w.owner, post, fresh.json.photo.id)
    expect(decided.status).toBe(409)
  })

  it('needs the right to approve: a viewer cannot', async () => {
    const post = await finishedPost()
    const { viewerOf } = await import('./post-support.ts')
    const viewer = await viewerOf(w, post.brandId, 'finished')
    expect((await use(viewer, post, post.pictureId)).status).toBe(403)
  })

  it('reads the owner description in place of the headline: the never-say list sees it, a missing headline cannot fail', async () => {
    const post = await finishedPost()
    await w.addRule(post.brandId, 'forbidden_word', 'cheapest')
    const clean = await use(w.owner, post, post.pictureId)
    expect(clean.json).toMatchObject({ state: 'awaiting_approval', failed: [] })
    const bad = await upload(w.owner, post.brandId, canva(44), {
      alt: 'The cheapest ceramic coating in town',
    })
    expect(bad.status, JSON.stringify(bad.json)).toBe(201)
    const latest = clean.json
    const failed = await use(
      w.owner,
      { ...post, versionId: latest.versionId, hash: (await versionRow(latest.versionId)).hash },
      bad.json.photo.id,
    )
    expect(failed.status).toBe(201)
    expect(failed.json.state).toBe('check_failed')
    expect(failed.json.failed.join(' ')).toContain('cheapest')
    const checks = await w.q(
      `select check_name, passed from app.check_result where content_version_id = $1 and kind = 'blocking' order by check_name`,
      [clean.json.versionId],
    )
    expect(checks).toEqual([
      { check_name: 'facts_current', passed: true },
      { check_name: 'forbidden_list', passed: true },
      { check_name: 'format_complete', passed: true },
      { check_name: 'one_call_to_action', passed: true },
    ])
  })

  it('still checks the caption, the hashtags and the call to action when the words are edited afterwards', async () => {
    const post = await finishedPost()
    const done = await use(w.owner, post, post.pictureId)
    const edited = await editVia(
      w.owner,
      { ...post, versionId: done.json.versionId },
      {
        ...CLEAN,
        caption: 'Coated once. DM us for a quote.',
      },
    )
    expect(edited.status).toBe(201)
    expect(edited.json.state).toBe('check_failed')
    const kept = await versionRow(edited.json.versionId)
    expect(kept.provenance.visual).toMatchObject({ finished: true })
    const good = await editVia(w.owner, post, CLEAN)
    expect(good.json.state).toBe('awaiting_approval')
  })

  it('goes back to the photo template when a photo is put on it again', async () => {
    const post = await finishedPost()
    const done = await use(w.owner, post, post.pictureId)
    const photo = await upload(w.owner, post.brandId, makeJpeg(900, 700, { comment: 'q' }), {
      kind: 'photo',
      subject: 'Degreaser',
    })
    const back = await w.owner.request('POST', contentPath(post.brandId, `/${post.itemId}/post-photo`), {
      body: {
        versionId: done.json.versionId,
        hash: (await versionRow(done.json.versionId)).hash,
        photoId: photo.json.photo.id,
      },
    })
    expect(back.status, JSON.stringify(back.json)).toBe(201)
    const row = await versionRow(back.json.versionId)
    expect(row.provenance.visual).toMatchObject({ photo: true, photoId: photo.json.photo.id })
    expect(row.provenance.visual.finished).toBeUndefined()
    expect(row.provenance.visual.finishedId).toBeUndefined()
  })

  it('shows a finished post on the Today card with its flag, and the picture cannot be deleted while a post shows it', async () => {
    const post = await finishedPost()
    await use(w.owner, post, post.pictureId)
    const today = (await w.owner.request('GET', contentPath(post.brandId, '/today'))).json
    const card = today.cards.find((c: { itemId: string }) => c.itemId === post.itemId)
    expect(card).toMatchObject({ finished: true, warning: null })
    await w.owner.request('POST', `${base(post.brandId)}/${post.pictureId}/retire`, { body: {} })
    const refused = await w.owner.request('DELETE', `${base(post.brandId)}/${post.pictureId}`)
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('photo_in_use')
  })
})
