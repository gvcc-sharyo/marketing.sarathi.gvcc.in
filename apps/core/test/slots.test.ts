import { withBrand } from '@mkt/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { moveState } from '../src/content/versions.ts'
import { planWeekFor } from '../src/content/plan.ts'
import {
  COPYWRITER,
  contentWorld,
  DIRECTOR,
  TEST_NOW,
  WEEK,
  variant,
  written,
  type ContentWorld,
} from './content-support.ts'
import { approveVia, contentPath, viewerOf, waitingPost, writeSlot } from './post-support.ts'

// Task 5 of M14: stop a slot, move it to another day of its week, and write a stopped slot again.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('slots')
}, 120_000)
afterAll(async () => {
  w.jobs.now = () => TEST_NOW
  await w?.stack.close()
})
const at = (date: Date) => {
  w.jobs.now = () => date
}

const slotPath = (brandId: string, slotId: string, verb: string) =>
  contentPath(brandId, `/slots/${slotId}/${verb}`)
const stop = (client: ContentWorld['owner'], brandId: string, slotId: string) =>
  client.request('POST', slotPath(brandId, slotId, 'stop'), { body: {} })
const move = (client: ContentWorld['owner'], brandId: string, slotId: string, day: string) =>
  client.request('POST', slotPath(brandId, slotId, 'move'), { body: { day } })
const restart = (client: ContentWorld['owner'], brandId: string, slotId: string) =>
  client.request('POST', slotPath(brandId, slotId, 'restart'), { body: {} })
const code = (reply: { json: { error: { code: string } } }) => reply.json.error.code
const stateOf = async (versionId: string) =>
  (await w.q('select state from app.content_version_state where content_version_id = $1', [versionId]))[0]
    .state as string
const requestOf = async (versionId: string) =>
  (await w.q('select closed_at from app.approval_request where content_version_id = $1', [versionId]))[0]
const planned = async () => {
  const made = await w.approvedBrief({ team: true })
  await planWeekFor(w.stack.appPool, w.jobs, {
    brandId: made.brandId,
    weekStart: WEEK,
    actor: { kind: 'user', userId: w.ownerId },
  })
  return made
}

describe('stop a slot', () => {
  it('stops a slot being written, asks its job to cancel, and ignores a result that still arrives', async () => {
    const { brandId, factId } = await planned()
    const [slot] = await w.slots(brandId)
    const reply = await stop(w.owner, brandId, slot!.id)
    expect(reply.status, JSON.stringify(reply.json)).toBe(200)
    expect(reply.json).toMatchObject({ state: 'stopped' })
    expect(await w.slots(brandId).then((s) => s[0])).toMatchObject({
      state: 'stopped',
      reason: 'You stopped this slot.',
    })
    expect(
      (await w.q('select cancel_requested from app.job_control where job_id = $1', [slot!.job_id]))[0]
        .cancel_requested,
    ).toBe(true)
    expect(
      await w.q(`select 1 from audit.log where brand_id = $1 and action = 'content.slot_stopped'`, [brandId]),
    ).toHaveLength(1)
    // The job's late result: the job says it was cancelled, and even if a result got in (the flag cleared as in a
    // race), the slot is no longer waiting for it, so nothing is written.
    const late = await w
      .reply(slot!.job_id!, COPYWRITER, written(variant([factId]), variant([factId], { caption: 'Two.' })))
      .then(
        () => 'accepted',
        (e: { code?: string }) => e.code ?? 'refused',
      )
    expect(['job_cancelled', 'accepted']).toContain(late)
    await w.q('update app.job_control set cancel_requested = false where job_id = $1', [slot!.job_id])
    const ignored = await w
      .reply(slot!.job_id!, COPYWRITER, written(variant([factId]), variant([factId], { caption: 'Three.' })))
      .catch((e: { code?: string }) => ({ refused: e.code }))
    void ignored
    const after = (await w.slots(brandId))[0]!
    expect(after.state).toBe('stopped')
    expect(await w.jobsOf(brandId, DIRECTOR)).toHaveLength(0)
    expect(after.content_item_id).toBeNull()
  })

  it('a waiting post is superseded and its request closed; an approved post is superseded too', async () => {
    const waiting = await waitingPost(w)
    const slot = (await w.slots(waiting.brandId))[0]!
    expect((await stop(w.owner, waiting.brandId, slot.id)).status).toBe(200)
    expect(await stateOf(waiting.versionId)).toBe('superseded')
    expect((await requestOf(waiting.versionId)).closed_at).not.toBeNull()
    expect((await w.slots(waiting.brandId))[0]).toMatchObject({ state: 'stopped' })

    const approved = await waitingPost(w)
    expect((await approveVia(w, w.owner, approved)).status).toBe(201)
    const second = (await w.slots(approved.brandId))[0]!
    expect((await stop(w.approver, approved.brandId, second.id)).status).toBe(200)
    expect(await stateOf(approved.versionId)).toBe('superseded')
    expect(
      await w.q(
        `select reason from app.approval_invalidation i join app.approval a on a.id = i.approval_id where a.content_version_id = $1`,
        [approved.versionId],
      ),
    ).toEqual([{ reason: 'slot_stopped' }])
  })

  it('refuses a post that is scheduled, and a slot already stopped; a viewer gets 403', async () => {
    const post = await waitingPost(w)
    await approveVia(w, w.owner, post)
    await withBrand(w.stack.appPool, post.brandId, (client) =>
      moveState(client, w.jobs, post.versionId, 'scheduled', { kind: 'system' }),
    )
    const slot = (await w.slots(post.brandId))[0]!
    const refused = await stop(w.owner, post.brandId, slot.id)
    expect(refused.status).toBe(409)
    expect(code(refused)).toBe('already_sent')
    expect(await stateOf(post.versionId)).toBe('scheduled')
    expect((await w.slots(post.brandId))[0]!.state).toBe('awaiting_approval')

    const second = (await w.slots(post.brandId))[1]!
    expect((await stop(w.owner, post.brandId, second.id)).status).toBe(200)
    expect(code(await stop(w.owner, post.brandId, second.id))).toBe('not_stoppable')
    const viewer = await viewerOf(w, post.brandId, 'stop')
    expect((await stop(viewer, post.brandId, (await w.slots(post.brandId))[2]!.id)).status).toBe(403)
  })

  it('stops a slot that needs a decision, and does not find a slot of another brand', async () => {
    const made = await planned()
    const other = await planned()
    const [slot] = await w.slots(made.brandId)
    await w.q(`update app.content_plan_slot set state = 'needs_decision', reason = 'No.' where id = $1`, [
      slot!.id,
    ])
    expect((await stop(w.owner, made.brandId, slot!.id)).status).toBe(200)
    const [theirs] = await w.slots(other.brandId)
    const stranger = await stop(w.owner, made.brandId, theirs!.id)
    expect(stranger.status).toBe(404)
    expect((await w.slots(other.brandId))[0]!.state).toBe('in_production')
  })
})

describe('move a slot', () => {
  it('moves it to another day of its week, and back again', async () => {
    const { brandId } = await planned()
    const [slot] = await w.slots(brandId)
    const before = slot!.day
    const moved = await move(w.approver, brandId, slot!.id, '2026-12-09')
    expect(moved.status, JSON.stringify(moved.json)).toBe(200)
    expect(moved.json).toMatchObject({ day: '2026-12-09' })
    expect((await w.slots(brandId)).map((s) => s.day)).toContain('2026-12-09')
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'content.slot_moved'`,
      [brandId],
    )
    expect(audit[0].detail).toMatchObject({ from: before, to: '2026-12-09' })
    expect((await move(w.owner, brandId, slot!.id, before)).status).toBe(200)
  })

  it('refuses a day outside the week, a day already past, a clash, a stopped slot and a viewer', async () => {
    const { brandId } = await planned()
    const slots = await w.slots(brandId)
    const [a, b, c] = slots
    const next = await move(w.owner, brandId, a!.id, '2026-12-14')
    expect([next.status, code(next)]).toEqual([400, 'day_outside_week'])
    const before = await move(w.owner, brandId, a!.id, '2026-12-03')
    expect([before.status, code(before)]).toEqual([400, 'day_outside_week'])
    // Inside the week but before today (the clock is on Wednesday).
    at(new Date('2026-12-09T05:00:00Z'))
    try {
      const past = await move(w.owner, brandId, a!.id, '2026-12-07')
      expect([past.status, code(past)]).toEqual([400, 'day_in_past'])
      expect((await move(w.owner, brandId, a!.id, '2026-12-09')).status).toBe(200)
    } finally {
      at(TEST_NOW)
    }
    // Same channel and topic on the same day is a clash.
    await w.q('update app.content_plan_slot set topic = $2 where id = $1', [c!.id, a!.topic])
    const clash = await move(w.owner, brandId, a!.id, c!.day)
    expect([clash.status, code(clash)]).toEqual([409, 'slot_clash'])
    await stop(w.owner, brandId, a!.id)
    const stopped = await move(w.owner, brandId, a!.id, '2026-12-10')
    expect([stopped.status, code(stopped)]).toEqual([409, 'slot_stopped'])
    const viewer = await viewerOf(w, brandId, 'move')
    expect((await move(viewer, brandId, b!.id, '2026-12-10')).status).toBe(403)
    expect(
      (await w.owner.request('POST', slotPath(brandId, b!.id, 'move'), { body: { day: 'tomorrow' } })).status,
    ).toBe(400)
  })

  it('a clash only the database sees (a move racing another) is 409 slot_clash, not a server error', async () => {
    const { brandId } = await planned()
    const [a, b] = await w.slots(brandId)
    // Another transaction, not yet committed, takes a's topic on the day a is about to move to.
    const other = await w.stack.db.admin.connect()
    try {
      await other.query('begin')
      await other.query('update app.content_plan_slot set topic = $2, day = $3 where id = $1', [
        b!.id,
        a!.topic,
        '2026-12-10',
      ])
      const moving = move(w.owner, brandId, a!.id, '2026-12-10')
      const end = Date.now() + 15_000
      for (;;) {
        const { rows } = await w.stack.db.admin.query(
          `select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        )
        if (rows[0].n > 0) break
        if (Date.now() > end) throw new Error('the move never waited')
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      await other.query('commit')
      const reply = await moving
      expect([reply.status, code(reply)]).toEqual([409, 'slot_clash'])
    } finally {
      await other.query('rollback').catch(() => undefined)
      other.release()
    }
  })

  it('moves the slot of a waiting post and the post follows (it reads its slot)', async () => {
    const post = await waitingPost(w)
    const slot = (await w.slots(post.brandId))[0]!
    expect((await move(w.owner, post.brandId, slot.id, '2026-12-10')).status).toBe(200)
    const plan = (await w.owner.request('GET', contentPath(post.brandId, '/plan'))).json.plans[0]
    expect(plan.slots.find((s: { id: string }) => s.id === slot.id)).toMatchObject({
      day: '2026-12-10',
      state: 'awaiting_approval',
    })
  })
})

describe('write a stopped slot again', () => {
  it('is for the platform owner: the slot is written again from nothing', async () => {
    const { brandId } = await planned()
    const [slot] = await w.slots(brandId)
    await stop(w.owner, brandId, slot!.id)
    // The cancelled job is no longer live; an approver and an admin may not restart.
    expect((await restart(w.approver, brandId, slot!.id)).status).toBe(403)
    expect((await restart(w.admin, brandId, slot!.id)).status).toBe(403)
    const reply = await restart(w.owner, brandId, slot!.id)
    expect(reply.status, JSON.stringify(reply.json)).toBe(200)
    const after = (await w.slots(brandId))[0]!
    expect(after).toMatchObject({ state: 'in_production', attempt: 0, reason: null })
    expect(after.job_id).not.toBe(slot!.job_id)
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(4)
    expect(code(await restart(w.owner, brandId, slot!.id))).toBe('not_stopped')
  })

  it('refuses while the brand is stopped by the kill switch', async () => {
    const { brandId } = await planned()
    const [slot] = await w.slots(brandId)
    await stop(w.owner, brandId, slot!.id)
    await w.q(
      `insert into app.kill_switch (brand_id, scope, active, set_by) values ($1, 'brand', true, $2)`,
      [brandId, w.ownerId],
    )
    const reply = await restart(w.owner, brandId, slot!.id)
    expect([reply.status, code(reply)]).toEqual([409, 'brand_stopped'])
  })

  it('writes the stopped slot of a post again onto the same item', async () => {
    const post = await waitingPost(w)
    const slot = (await w.slots(post.brandId))[0]!
    await stop(w.owner, post.brandId, slot.id)
    expect((await restart(w.owner, post.brandId, slot.id)).status).toBe(200)
    const again = await writeSlot(w, post.brandId, post.factId, 0, 'Written again after the stop.')
    expect(again.itemId).toBe(post.itemId)
    expect(again.versionId).not.toBe(post.versionId)
  })
})
