import { withBrand } from '@mkt/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { moveState } from '../src/content/versions.ts'
import { contentWorld, type ContentWorld } from './content-support.ts'
import { approveVia, contentPath, editVia, versionsOf, viewerOf, waitingPost, CLEAN } from './post-support.ts'

// Task 3 of M14: undoing an approval while nothing has been sent. Ruling R38: the same text becomes the next
// version, which waits again after the same checks; the old approval stays as history, cancelled.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('post-undo')
}, 120_000)
afterAll(async () => w?.stack.close())

const undoVia = (
  client: { request: ContentWorld['owner']['request'] },
  post: { brandId: string; itemId: string; versionId: string },
) =>
  client.request('POST', contentPath(post.brandId, `/${post.itemId}/versions/${post.versionId}/undo`), {
    body: {},
  })

describe('undoing an approval', () => {
  it('makes a new waiting version with the same text, cancels the approval and keeps it as history', async () => {
    const post = await waitingPost(w, 'A caption to take back.')
    const approved = await approveVia(w, w.owner, post)
    expect(approved.status).toBe(201)
    const undone = await undoVia(w.owner, post)
    expect(undone.status, JSON.stringify(undone.json)).toBe(201)
    expect(undone.json).toMatchObject({ number: 2, state: 'awaiting_approval', failed: [] })

    const versions = await versionsOf(w, post)
    expect(versions.map((v) => [v.number, v.state])).toEqual([
      [1, 'superseded'],
      [2, 'awaiting_approval'],
    ])
    expect(versions[1]!.payload.caption).toBe('A caption to take back.')
    expect((versions[1]!.provenance as Record<string, unknown>).undoneFrom).toBe(post.versionId)
    expect(versions[1]!.checks.filter((c) => c.kind === 'blocking' && c.passed === true)).toHaveLength(4)
    const approvals = await w.q(
      `select a.id, i.reason from app.approval a
         left join app.approval_invalidation i on i.approval_id = a.id
        where a.content_version_id = $1`,
      [post.versionId],
    )
    expect(approvals).toEqual([{ id: approved.json.approvalId, reason: 'undone' }])
    expect(
      await w.q(`select 1 from audit.log where action = 'approval.undone' and brand_id = $1`, [post.brandId]),
    ).toHaveLength(1)
    // It waits again: it can be approved (the text is the same, so is the hash).
    const again = await approveVia(w, w.owner, { ...post, versionId: versions[1]!.id }, versions[1]!.hash)
    expect(again.status, JSON.stringify(again.json)).toBe(201)
  })

  it('a second undo, and an undo of a waiting post, are refused', async () => {
    const post = await waitingPost(w)
    await approveVia(w, w.owner, post)
    expect((await undoVia(w.owner, post)).status).toBe(201)
    const second = await undoVia(w.owner, post)
    expect(second.status).toBe(409)
    expect(second.json.error.code).toBe('cannot_undo')
    const waiting = (await versionsOf(w, post))[1]!
    const third = await undoVia(w.owner, { ...post, versionId: waiting.id })
    expect(third.status).toBe(409)
    expect(third.json.error.code).toBe('cannot_undo')
    expect(await versionsOf(w, post)).toHaveLength(2)
  })

  it('is refused once the post is scheduled, with a plain message', async () => {
    const post = await waitingPost(w)
    await approveVia(w, w.owner, post)
    await withBrand(w.stack.appPool, post.brandId, (client) =>
      moveState(client, w.jobs, post.versionId, 'scheduled', { kind: 'system' }),
    )
    const refused = await undoVia(w.owner, post)
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('cannot_undo')
    expect(refused.json.error.message).toBe(
      'This post has already been sent or scheduled and can no longer be taken back.',
    )
    expect(await versionsOf(w, post)).toHaveLength(1)
  })

  it('an approver may undo, a viewer gets 403', async () => {
    const post = await waitingPost(w)
    await approveVia(w, w.owner, post)
    const viewer = await viewerOf(w, post.brandId, 'undo')
    expect((await undoVia(viewer, post)).status).toBe(403)
    expect((await undoVia(w.approver, post)).status).toBe(201)
  })

  it('works on an edited post, and after a forbidden word was added it waits as check_failed with the reason', async () => {
    const post = await waitingPost(w)
    const edited = await editVia(w.owner, post, CLEAN)
    const second = { ...post, versionId: edited.json.versionId as string }
    const hash = (await versionsOf(w, post))[1]!.hash
    expect((await approveVia(w, w.owner, second, hash)).status).toBe(201)
    // A rule added after the approval: the same text no longer passes when it is checked again.
    await w.addRule(post.brandId, 'forbidden_word', 'shining')
    const undone = await undoVia(w.owner, second)
    expect(undone.status, JSON.stringify(undone.json)).toBe(201)
    expect(undone.json.state).toBe('check_failed')
    expect(undone.json.failed[0]).toMatch(/shining/)
  })

  it('is for posts only: a brief is refused', async () => {
    const made = await w.approvedBrief({ team: true })
    const reply = await undoVia(w.owner, made)
    expect(reply.status).toBe(400)
    expect(reply.json.error.code).toBe('not_a_post')
  })
})
