import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { contentWorld, TEST_NOW, type ContentWorld } from './content-support.ts'
import {
  approveVia,
  contentPath,
  editVia,
  versionsOf,
  viewerOf,
  waitingPost,
  type WaitingPost,
} from './post-support.ts'

// Manual posting (R167 to R175): the owner posts an approved post by hand and records it.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('manual-post')
}, 120_000)
afterAll(async () => w?.stack.close())

const base = (post: Pick<WaitingPost, 'brandId' | 'itemId' | 'versionId'>) =>
  contentPath(post.brandId, `/${post.itemId}/versions/${post.versionId}`)
const markVia = (client: ContentWorld['owner'], post: WaitingPost, body: Record<string, unknown> = {}) =>
  client.request('POST', `${base(post)}/mark-posted`, {
    body: { hash: post.hash, hash_scheme: 'cv1', ...body },
  })
const unmarkVia = (client: ContentWorld['owner'], post: WaitingPost) =>
  client.request('POST', `${base(post)}/unmark-posted`, { body: {} })
const stateOf = async (post: WaitingPost) =>
  (await versionsOf(w, post)).find((v) => v.id === post.versionId)!.state

async function approvedPost(caption?: string): Promise<WaitingPost> {
  const post = await waitingPost(w, caption)
  expect((await approveVia(w, w.owner, post)).status).toBe(201)
  return post
}

describe('marking a post as posted', () => {
  it('moves an approved post to posted, keeps the record and writes the audit entries', async () => {
    const post = await approvedPost('Posted by hand.')
    const reply = await markVia(w.owner, post, { link: 'https://www.instagram.com/p/abc123/' })
    expect(reply.status, JSON.stringify(reply.json)).toBe(201)
    expect(reply.json).toMatchObject({
      versionId: post.versionId,
      state: 'published',
      link: 'https://www.instagram.com/p/abc123/',
    })
    expect(await stateOf(post)).toBe('published')
    const rows = await w.q(
      'select post_link, undone_at, recorded_by from app.manual_post where content_version_id = $1',
      [post.versionId],
    )
    expect(rows).toEqual([
      { post_link: 'https://www.instagram.com/p/abc123/', undone_at: null, recorded_by: w.ownerId },
    ])
    const audit = await w.q(
      `select action from audit.log where brand_id = $1 and subject = $2 and action in ('content.marked_posted','content.state_changed') order by id`,
      [post.brandId, post.versionId],
    )
    expect(audit.map((a) => a.action)).toContain('content.marked_posted')
    // The item read says so, on the version.
    const item = await w.owner.request('GET', contentPath(post.brandId, `/${post.itemId}`))
    const shown = item.json.versions.find((v: { id: string }) => v.id === post.versionId)
    expect(shown.manualPost).toMatchObject({ link: 'https://www.instagram.com/p/abc123/' })
    expect(typeof shown.manualPost.postedAt).toBe('string')
    // Nothing about the version itself changed: same hash, same approval.
    expect(shown.hash).toBe(post.hash)
  })

  it('takes a time the owner gives, and refuses one in the future or before the approval', async () => {
    const post = await approvedPost('A time given.')
    const future = await markVia(w.owner, post, { postedAt: new Date(Date.now() + 3_600_000).toISOString() })
    expect(future.status).toBe(400)
    expect(future.json.error.code).toBe('posted_in_future')
    const before = await markVia(w.owner, post, { postedAt: '2020-01-01T00:00:00.000Z' })
    expect(before.status).toBe(400)
    expect(before.json.error.code).toBe('posted_before_approval')
    expect(await stateOf(post)).toBe('approved')
    const ok = await markVia(w.owner, post, { postedAt: new Date(Date.now() - 60_000).toISOString() })
    expect(ok.status, JSON.stringify(ok.json)).toBe(201)
  })

  it('refuses a link that is not https, a wrong hash, a post that waits, and a second marking', async () => {
    const waiting = await waitingPost(w, 'Still waiting.')
    const early = await markVia(w.owner, waiting)
    expect(early.status).toBe(409)
    expect(early.json.error.code).toBe('not_approved')
    const post = await approvedPost('Refusals.')
    expect((await markVia(w.owner, post, { link: 'http://x.example/p' })).status).toBe(400)
    expect((await markVia(w.owner, post, { link: 'javascript:alert(1)' })).status).toBe(400)
    const wrong = await markVia(w.owner, post, { hash: 'sha256:' + '0'.repeat(64) })
    expect(wrong.status).toBe(409)
    expect(wrong.json.error.code).toBe('stale_hash')
    expect(await stateOf(post)).toBe('approved')
    expect((await markVia(w.owner, post)).status).toBe(201)
    const second = await markVia(w.owner, post)
    expect(second.status).toBe(409)
    expect(second.json.error.code).toBe('already_posted')
  })

  it('an approver may mark it, a viewer gets 403 and nothing changes', async () => {
    const post = await approvedPost('Who may mark.')
    const viewer = await viewerOf(w, post.brandId, 'mark')
    expect((await markVia(viewer, post)).status).toBe(403)
    expect(await stateOf(post)).toBe('approved')
    expect((await markVia(w.approver, post)).status).toBe(201)
  })

  it('is for a post only: a brief is refused', async () => {
    const made = await w.approvedBrief({ team: true })
    const reply = await w.owner.request('POST', `${base(made)}/mark-posted`, {
      body: { hash: made.hash, hash_scheme: 'cv1' },
    })
    expect([400, 403, 409]).toContain(reply.status)
    expect(reply.status).not.toBe(201)
  })

  it('closes the post: it cannot be taken back or edited while posted', async () => {
    const post = await approvedPost('Closed once posted.')
    await markVia(w.owner, post)
    const undo = await w.owner.request('POST', `${base(post)}/undo`, { body: {} })
    expect(undo.status).toBe(409)
    expect(undo.json.error.code).toBe('cannot_undo')
    const edit = await editVia(w.owner, post, {
      caption: 'Changed.',
      hashtags: [],
      callToAction: 'Book a fitting',
    })
    expect(edit.status).toBe(409)
    expect(await versionsOf(w, post)).toHaveLength(1)
  })
})

describe('not posted after all', () => {
  it('returns the post to approved with the same hash, keeps the record as history and may be marked again', async () => {
    const post = await approvedPost('Marked by mistake.')
    await markVia(w.owner, post)
    const undone = await unmarkVia(w.owner, post)
    expect(undone.status, JSON.stringify(undone.json)).toBe(201)
    expect(undone.json.state).toBe('approved')
    expect(await stateOf(post)).toBe('approved')
    const rows = await w.q(
      'select undone_at is not null as undone from app.manual_post where content_version_id = $1',
      [post.versionId],
    )
    expect(rows).toEqual([{ undone: true }])
    const item = await w.owner.request('GET', contentPath(post.brandId, `/${post.itemId}`))
    expect(item.json.versions[0].manualPost ?? null).toBeNull()
    expect(item.json.versions[0].hash).toBe(post.hash)
    expect(
      await w.q(`select 1 from audit.log where action = 'content.unmarked_posted' and subject = $1`, [
        post.versionId,
      ]),
    ).toHaveLength(1)
    expect((await markVia(w.owner, post)).status).toBe(201)
    expect(
      await w.q('select 1 from app.manual_post where content_version_id = $1', [post.versionId]),
    ).toHaveLength(2)
  })

  it('is refused for a post that is not posted, and for a viewer', async () => {
    const post = await approvedPost('Not posted yet.')
    const refused = await unmarkVia(w.owner, post)
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('not_posted')
    await markVia(w.owner, post)
    const viewer = await viewerOf(w, post.brandId, 'unmark')
    expect((await unmarkVia(viewer, post)).status).toBe(403)
    expect(await stateOf(post)).toBe('published')
  })

  it('after it, the approval can still be taken back as before', async () => {
    const post = await approvedPost('Back to waiting.')
    await markVia(w.owner, post)
    await unmarkVia(w.owner, post)
    const undo = await w.owner.request('POST', `${base(post)}/undo`, { body: {} })
    expect(undo.status, JSON.stringify(undo.json)).toBe(201)
    expect(undo.json.state).toBe('awaiting_approval')
  })
})

describe('the picture to download', () => {
  it('is a PNG of the size the post was drawn for, as an attachment, for anyone who may read the post', async () => {
    const post = await approvedPost('A picture to download.')
    const reply = await w.owner.request('GET', `${base(post)}/post-picture`)
    expect(reply.status).toBe(200)
    expect(reply.headers.get('content-type')).toBe('image/png')
    expect(reply.headers.get('content-disposition')).toMatch(/^attachment; filename="[a-z0-9-]+\.png"$/)
    expect(reply.headers.get('x-content-type-options')).toBe('nosniff')
    expect(reply.bytes.subarray(1, 4).toString()).toBe('PNG')
    // A picture with no photo is square; one drawn on a photo for Instagram is 1080 by 1350 (publishing-media.test.ts).
    expect(reply.bytes.readUInt32BE(16)).toBe(1080)
    expect(reply.bytes.readUInt32BE(20)).toBe(1080)
    const viewer = await viewerOf(w, post.brandId, 'picture')
    expect((await viewer.request('GET', `${base(post)}/post-picture`)).status).toBe(200)
    const none = await w.owner.request(
      'GET',
      `${contentPath(post.brandId, `/${post.itemId}/versions/00000000-0000-4000-8000-000000000000/post-picture`)}`,
    )
    expect(none.status).toBe(404)
  })
})

describe('Today and the plan', () => {
  it('lists an approved post as ready, then as posted, and the slot says so', async () => {
    const post = await approvedPost('Ready then posted.')
    // A planned day far ahead, so the post is not late whenever the suite runs.
    await w.q(`update app.content_plan_slot set day = '2099-01-05' where id = $1`, [post.slotId])
    const ready = await w.owner.request('GET', contentPath(post.brandId, '/today'))
    expect(ready.status).toBe(200)
    expect(ready.json.ready.map((r: { itemId: string }) => r.itemId)).toContain(post.itemId)
    const card = ready.json.ready.find((r: { itemId: string }) => r.itemId === post.itemId)
    expect(card).toMatchObject({
      versionId: post.versionId,
      hash: post.hash,
      channel: 'Instagram',
      late: false,
    })
    expect(card.picture).toMatch(/\/versions\/[0-9a-f-]+\/picture$/)
    expect(ready.json.cards.map((c: { itemId: string }) => c.itemId)).not.toContain(post.itemId)
    const plan = await w.owner.request('GET', contentPath(post.brandId, '/plan'))
    expect(plan.json.plans[0].slots.find((s: { id: string }) => s.id === post.slotId).state).toBe('approved')

    await markVia(w.owner, post)
    const after = await w.owner.request('GET', contentPath(post.brandId, '/today'))
    expect(after.json.ready.map((r: { itemId: string }) => r.itemId)).not.toContain(post.itemId)
    expect(after.json.posted.map((r: { itemId: string }) => r.itemId)).toContain(post.itemId)
    const plan2 = await w.owner.request('GET', contentPath(post.brandId, '/plan'))
    expect(plan2.json.plans[0].slots.find((s: { id: string }) => s.id === post.slotId).state).toBe('posted')
  })

  it('flags a ready post whose planned day has passed, gently', async () => {
    const post = await approvedPost('Late one.')
    await w.q(`update app.content_plan_slot set day = '2020-01-02' where id = $1`, [post.slotId])
    const reply = await w.owner.request('GET', contentPath(post.brandId, '/today'))
    expect(reply.json.ready.find((r: { itemId: string }) => r.itemId === post.itemId).late).toBe(true)
  })

  it('a posted slot cannot be stopped', async () => {
    const post = await approvedPost('Not stoppable.')
    await markVia(w.owner, post)
    const stop = await w.owner.request('POST', contentPath(post.brandId, `/slots/${post.slotId}/stop`), {
      body: {},
    })
    expect(stop.status).toBe(409)
    expect(stop.json.error.code).toBe('already_sent')
  })
})

void TEST_NOW
