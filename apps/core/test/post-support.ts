import { expect } from 'vitest'
import { planWeekFor } from '../src/content/plan.ts'
import { addUser, enrolledClient, type TestClient } from './support.ts'
import {
  COPYWRITER,
  DIRECTOR,
  reviewed,
  variant,
  WEEK,
  written,
  type ContentWorld,
} from './content-support.ts'

// Shared by the M14 post tests: a brand whose week is planned and whose first slot holds a post waiting for approval.

export interface WaitingPost {
  brandId: string
  factId: string
  slotId: string
  itemId: string
  versionId: string
  hash: string
}

export const contentPath = (brandId: string, rest: string) => `/api/v1/brands/${brandId}/content${rest}`

// A brand with the team (admin and approver) and a planned week; the first slot's post is written and waiting.
export async function waitingPost(
  w: ContentWorld,
  caption = 'Open since 2019, and still coating cars with care.',
  opts: { team?: boolean } = { team: true },
): Promise<WaitingPost> {
  const { brandId, factId } = await w.approvedBrief(opts)
  await planWeekFor(w.stack.appPool, w.jobs, {
    brandId,
    weekStart: WEEK,
    actor: { kind: 'user', userId: w.ownerId },
  })
  return writeSlot(w, brandId, factId, 0, caption)
}

// Plays the writer and the director for the nth slot; returns the post that waits.
export async function writeSlot(
  w: ContentWorld,
  brandId: string,
  factId: string,
  nth: number,
  caption: string,
): Promise<WaitingPost> {
  const slot = (await w.slots(brandId))[nth]!
  await w.reply(
    slot.job_id!,
    COPYWRITER,
    written(variant([factId], { caption }), variant([factId], { caption: `${caption} (other)` })),
  )
  await w.reply((await w.slots(brandId))[nth]!.job_id!, DIRECTOR, reviewed(2, 0))
  const done = (await w.slots(brandId))[nth]!
  expect(done.state).toBe('awaiting_approval')
  const row = (
    await w.q(
      `select i.id as item_id, v.id as version_id, v.hash from app.content_item i
         join app.content_version v on v.id = i.current_version_id where i.id = $1`,
      [done.content_item_id],
    )
  )[0]
  return {
    brandId,
    factId,
    slotId: done.id,
    itemId: row.item_id as string,
    versionId: row.version_id as string,
    hash: row.hash as string,
  }
}

export const approveVia = (w: ContentWorld, client: TestClient, post: WaitingPost, hash = post.hash) =>
  client.request('POST', contentPath(post.brandId, `/${post.itemId}/versions/${post.versionId}/approve`), {
    body: { hash, hash_scheme: 'cv1' },
  })

// Edits as the screen does: against the version it shows. The version shown is the item's current one, read first
// (a person who may not read it falls back to the post's own), unless the body names another.
export async function editVia(
  client: TestClient,
  post: { brandId: string; itemId: string; versionId?: string; hash?: string },
  body: Record<string, unknown>,
) {
  let shown: { versionId?: string; hash?: string } = { versionId: post.versionId, hash: post.hash }
  const read = await client.request('GET', contentPath(post.brandId, `/${post.itemId}`))
  if (read.status === 200) {
    const latest = (read.json.versions as { id: string; number: number; hash: string }[]).reduce((a, b) =>
      b.number > a.number ? b : a,
    )
    shown = { versionId: latest.id, hash: latest.hash }
  }
  return client.request('POST', contentPath(post.brandId, `/${post.itemId}/post-edit`), {
    body: { ...shown, ...body },
  })
}

export const CLEAN = {
  caption: 'Coated once, shining for years.',
  hashtags: ['ceramic'],
  callToAction: 'Book a fitting',
}

// Every version of the item with its state, as the item route shows it.
export async function versionsOf(w: ContentWorld, post: { brandId: string; itemId: string }) {
  const reply = await w.owner.request('GET', contentPath(post.brandId, `/${post.itemId}`))
  expect(reply.status).toBe(200)
  return reply.json.versions as {
    id: string
    number: number
    state: string
    hash: string
    payload: Record<string, unknown>
    provenance: Record<string, unknown> | null
    checks: { name: string; kind: string; passed: boolean | null; detail: { reason: string | null } }[]
  }[]
}

// A person with the viewer role in the brand, signed in.
export async function viewerOf(w: ContentWorld, brandId: string, tag: string): Promise<TestClient> {
  const email = `viewer-${tag}@post-support.test`
  await addUser(w.stack, { email, password: 'correct horse battery', role: 'viewer', brandId })
  return (await enrolledClient(w.stack, email, 'correct horse battery')).client
}
