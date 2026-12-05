import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { contentWorld, type ContentWorld } from './content-support.ts'
import {
  contentPath,
  editVia,
  CLEAN,
  viewerOf,
  waitingPost,
  writeSlot,
  type WaitingPost,
} from './post-support.ts'

// Task 4 of M14: one button approves every post that passed. Each post is approved against its own hash, in its own
// transaction; one that changed, was already decided or is not bulk-allowed is skipped and the rest go through.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('bulk')
}, 120_000)
afterAll(async () => w?.stack.close())

// Three posts waiting in one brand (the brief cadence is three a week).
async function threePosts(): Promise<WaitingPost[]> {
  const first = await waitingPost(w, 'First caption for the week.')
  const second = await writeSlot(w, first.brandId, first.factId, 1, 'Second caption for the week.')
  const third = await writeSlot(w, first.brandId, first.factId, 2, 'Third caption for the week.')
  return [first, second, third]
}
const entry = (post: WaitingPost, hash = post.hash) => ({
  itemId: post.itemId,
  versionId: post.versionId,
  hash,
  hash_scheme: 'cv1',
})
const bulk = (client: ContentWorld['owner'], brandId: string, items: unknown[]) =>
  client.request('POST', contentPath(brandId, '/approve-bulk'), { body: { items } })
const stateOf = async (versionId: string) =>
  (await w.q('select state from app.content_version_state where content_version_id = $1', [versionId]))[0]
    .state as string

describe('approve all that passed', () => {
  it('approves three posts, each with its own approval row and hash', async () => {
    const posts = await threePosts()
    const reply = await bulk(
      w.owner,
      posts[0]!.brandId,
      posts.map((p) => entry(p)),
    )
    expect(reply.status, JSON.stringify(reply.json)).toBe(200)
    expect(reply.json.skipped).toEqual([])
    expect(reply.json.approved).toHaveLength(3)
    const rows = await w.q(
      `select content_version_id, version_hash from app.approval where brand_id = $1 and decision = 'approved'
          and content_version_id = any($2::uuid[])`,
      [posts[0]!.brandId, posts.map((p) => p.versionId)],
    )
    expect(rows).toHaveLength(3)
    for (const post of posts) {
      expect(rows.find((r) => r.content_version_id === post.versionId)!.version_hash).toBe(post.hash)
      expect(await stateOf(post.versionId)).toBe('approved')
    }
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'approval.bulk_run'`,
      [posts[0]!.brandId],
    )
    expect(audit).toHaveLength(1)
    expect(audit[0].detail).toMatchObject({ approved: 3, skipped: 0 })
    // Each approval is the normal one, with its own audit entry (the brand's brief was approved first).
    expect(
      await w.q(
        `select 1 from audit.log where brand_id = $1 and action = 'approval.approved' and subject = any($2::text[])`,
        [posts[0]!.brandId, posts.map((p) => p.versionId)],
      ),
    ).toHaveLength(3)
  })

  it('skips a post that changed since it was shown, and approves the other two', async () => {
    const posts = await threePosts()
    const edited = await editVia(w.owner, posts[1]!, CLEAN)
    expect(edited.status).toBe(201)
    const reply = await bulk(
      w.owner,
      posts[0]!.brandId,
      posts.map((p) => entry(p)),
    )
    expect(reply.status).toBe(200)
    expect(reply.json.approved.map((a: { itemId: string }) => a.itemId).sort()).toEqual(
      [posts[0]!.itemId, posts[2]!.itemId].sort(),
    )
    expect(reply.json.skipped).toEqual([
      { itemId: posts[1]!.itemId, code: 'stale_hash', message: 'It changed since you saw it.' },
    ])
    expect(await stateOf(edited.json.versionId)).toBe('awaiting_approval')
  })

  it('skips a post sent with its current version but a wrong hash, and approves the rest', async () => {
    const posts = await threePosts()
    const reply = await bulk(w.owner, posts[0]!.brandId, [
      entry(posts[0]!),
      entry(posts[1]!, 'sha256:not-the-hash-it-showed'),
      entry(posts[2]!),
    ])
    expect(reply.status, JSON.stringify(reply.json)).toBe(200)
    expect(reply.json.skipped).toEqual([
      { itemId: posts[1]!.itemId, code: 'stale_hash', message: 'It changed since you saw it.' },
    ])
    expect(reply.json.approved).toHaveLength(2)
    expect(await stateOf(posts[1]!.versionId)).toBe('awaiting_approval')
  })

  it('skips a post already decided', async () => {
    const posts = await threePosts()
    await w.owner.request(
      'POST',
      contentPath(posts[0]!.brandId, `/${posts[0]!.itemId}/versions/${posts[0]!.versionId}/approve`),
      { body: { hash: posts[0]!.hash, hash_scheme: 'cv1' } },
    )
    const reply = await bulk(
      w.owner,
      posts[0]!.brandId,
      posts.map((p) => entry(p)),
    )
    expect(reply.json.approved).toHaveLength(2)
    expect(reply.json.skipped).toEqual([
      expect.objectContaining({ itemId: posts[0]!.itemId, code: 'already_decided' }),
    ])
  })

  it('skips a brief as not_bulk and leaves it waiting', async () => {
    const made = await w.withBrief({ team: true })
    const reply = await bulk(w.owner, made.brandId, [
      { itemId: made.itemId, versionId: made.versionId, hash: made.hash, hash_scheme: 'cv1' },
    ])
    expect(reply.status).toBe(200)
    expect(reply.json.approved).toEqual([])
    expect(reply.json.skipped).toEqual([expect.objectContaining({ itemId: made.itemId, code: 'not_bulk' })])
    expect(await stateOf(made.versionId)).toBe('awaiting_approval')
  })

  it('skips every post when the brand allows no kind', async () => {
    const posts = await threePosts()
    const set = await w.owner.request('PATCH', `/api/v1/brands/${posts[0]!.brandId}/approval-settings`, {
      body: { bulkKinds: [] },
    })
    expect(set.status, JSON.stringify(set.json)).toBe(200)
    const reply = await bulk(
      w.owner,
      posts[0]!.brandId,
      posts.map((p) => entry(p)),
    )
    expect(reply.json.approved).toEqual([])
    expect(reply.json.skipped.map((s: { code: string }) => s.code)).toEqual([
      'not_bulk',
      'not_bulk',
      'not_bulk',
    ])
    for (const post of posts) expect(await stateOf(post.versionId)).toBe('awaiting_approval')
  })

  it('an approver may call it, a viewer gets 403, and the list holds 1 to 50 items', async () => {
    const posts = await threePosts()
    const brandId = posts[0]!.brandId
    const viewer = await viewerOf(w, brandId, 'bulk')
    expect((await bulk(viewer, brandId, [entry(posts[0]!)])).status).toBe(403)
    expect((await bulk(w.owner, brandId, [])).status).toBe(400)
    expect((await bulk(w.owner, brandId, Array(51).fill(entry(posts[0]!)))).status).toBe(400)
    const ok = await bulk(w.approver, brandId, [entry(posts[0]!)])
    expect(ok.status, JSON.stringify(ok.json)).toBe(200)
    expect(ok.json.approved).toHaveLength(1)
  })

  it('does not find a post of another brand', async () => {
    const [mine] = await threePosts()
    const [other] = await threePosts()
    const reply = await bulk(w.owner, mine!.brandId, [entry(other!)])
    expect(reply.json.approved).toEqual([])
    expect(reply.json.skipped[0]).toMatchObject({ code: 'not_found' })
    expect(await stateOf(other!.versionId)).toBe('awaiting_approval')
  })
})
