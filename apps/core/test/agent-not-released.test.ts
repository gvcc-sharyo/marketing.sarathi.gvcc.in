import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { planWeekFor } from '../src/content/plan.ts'
import { planDue } from '../src/content/plan-due.ts'
import { registerSocialPostChangeHandler } from '../src/content/post-change.ts'
import {
  COPYWRITER,
  contentWorld,
  DIRECTOR,
  reviewed,
  TEST_NOW,
  variant,
  WEEK,
  written,
  type ContentWorld,
} from './content-support.ts'
import { contentPath } from './post-support.ts'

// While the released copywriter is not the one the files carry (a new copywriter is deployed but not yet released),
// every way of starting a copywriter job is refused up front with one plain message. Nothing is written, no job is
// made to die in the dead-letter. Each entry point is tried: plan, ask for changes, write it again, plan again, the
// Creative Director's revise path, and the weekly tick.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('agent-not-released')
  registerSocialPostChangeHandler(w.stack.changeHandlers, w.jobs)
}, 120_000)
afterAll(async () => {
  w.jobs.now = () => TEST_NOW
  await w?.stack.close()
})

const MESSAGE = 'The writer is being updated. Try again after the owner releases it.'
const code = (reply: { json: { error: { code: string } } }) => reply.json.error.code

// Runs the step while the released copywriter differs from the files, and puts the release back afterwards.
async function whileUnreleased<T>(step: () => Promise<T>): Promise<T> {
  const [{ files_hash: original }] = await w.q(
    `select files_hash from app.agent_definition_version where agent = 'copywriter' and live`,
  )
  await w.q(
    `update app.agent_definition_version set files_hash = 'not-these-files' where agent = 'copywriter' and live`,
  )
  try {
    return await step()
  } finally {
    await w.q(`update app.agent_definition_version set files_hash = $1 where agent = 'copywriter' and live`, [
      original,
    ])
  }
}
const copywriterJobs = async (brandId: string) => (await w.jobsOf(brandId, COPYWRITER)).length

describe('a copywriter job is not started while the writer is not released', () => {
  it('refuses to plan a week, and writes nothing', async () => {
    const { brandId } = await w.approvedBrief({ team: true })
    const reply = await whileUnreleased(() =>
      w.owner.request('POST', contentPath(brandId, '/plan'), { body: { weekStart: WEEK } }),
    )
    expect(reply.status).toBe(409)
    expect(code(reply)).toBe('agent_not_released')
    expect(reply.json.error.message).toBe(MESSAGE)
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
    expect(await copywriterJobs(brandId)).toBe(0)
    // Released again, the same request plans.
    expect(
      (await w.owner.request('POST', contentPath(brandId, '/plan'), { body: { weekStart: WEEK } })).status,
    ).toBe(200)
  })

  it('refuses ask for changes on a post, keeping the post as it was', async () => {
    const { brandId, factId } = await w.approvedBrief({ team: true })
    await planWeekFor(w.stack.appPool, w.jobs, {
      brandId,
      weekStart: WEEK,
      actor: { kind: 'user', userId: w.ownerId },
    })
    const slot = (await w.slots(brandId))[0]!
    await w.reply(
      slot.job_id!,
      COPYWRITER,
      written(variant([factId]), variant([factId], { caption: 'Other.' })),
    )
    await w.reply((await w.slots(brandId))[0]!.job_id!, DIRECTOR, reviewed(2, 0))
    const done = (await w.slots(brandId))[0]!
    const row = (
      await w.q(
        `select i.id as item_id, v.id as version_id from app.content_item i
           join app.content_version v on v.id = i.current_version_id where i.id = $1`,
        [done.content_item_id],
      )
    )[0]
    const before = await copywriterJobs(brandId)
    const reply = await whileUnreleased(() =>
      w.owner.request('POST', contentPath(brandId, `/${row.item_id}/versions/${row.version_id}/changes`), {
        body: { comment: 'Shorter, please.' },
      }),
    )
    expect(reply.status, JSON.stringify(reply.json)).toBe(409)
    expect(code(reply)).toBe('agent_not_released')
    expect(await copywriterJobs(brandId)).toBe(before)
    expect(
      (
        await w.q('select state from app.content_version_state where content_version_id = $1', [
          row.version_id,
        ])
      )[0].state,
    ).toBe('awaiting_approval')
  })

  it('refuses to write a stopped slot again', async () => {
    const { brandId } = await w.approvedBrief({ team: true })
    await planWeekFor(w.stack.appPool, w.jobs, {
      brandId,
      weekStart: WEEK,
      actor: { kind: 'user', userId: w.ownerId },
    })
    const [slot] = await w.slots(brandId)
    await w.owner.request('POST', contentPath(brandId, `/slots/${slot!.id}/stop`), { body: {} })
    const before = await copywriterJobs(brandId)
    const reply = await whileUnreleased(() =>
      w.owner.request('POST', contentPath(brandId, `/slots/${slot!.id}/restart`), { body: {} }),
    )
    expect(reply.status).toBe(409)
    expect(code(reply)).toBe('agent_not_released')
    expect(await copywriterJobs(brandId)).toBe(before)
    expect((await w.slots(brandId))[0]!.state).toBe('stopped')
  })

  it('refuses to plan the week again', async () => {
    const { brandId } = await w.approvedBrief({ team: true })
    await planWeekFor(w.stack.appPool, w.jobs, {
      brandId,
      weekStart: WEEK,
      actor: { kind: 'user', userId: w.ownerId },
    })
    for (const s of await w.slots(brandId))
      await w.owner.request('POST', contentPath(brandId, `/slots/${s.id}/stop`), { body: {} })
    const before = await w.slots(brandId)
    const reply = await whileUnreleased(() =>
      w.owner.request('POST', contentPath(brandId, '/plan/replan'), { body: { weekStart: WEEK } }),
    )
    expect(reply.status).toBe(409)
    expect(code(reply)).toBe('agent_not_released')
    expect(await w.slots(brandId)).toHaveLength(before.length)
  })

  it("does not send the Creative Director's revise to a writer that is not released: the slot says so and waits", async () => {
    const { brandId, factId } = await w.approvedBrief({ team: true })
    await planWeekFor(w.stack.appPool, w.jobs, {
      brandId,
      weekStart: WEEK,
      actor: { kind: 'user', userId: w.ownerId },
    })
    const slot = (await w.slots(brandId))[0]!
    await w.reply(
      slot.job_id!,
      COPYWRITER,
      written(
        variant([factId]),
        variant([factId], { caption: 'Other.' }),
        variant([factId], { caption: 'Third.' }),
      ),
    )
    const directorJob = (await w.slots(brandId))[0]!.job_id!
    const before = await copywriterJobs(brandId)
    await whileUnreleased(() => w.reply(directorJob, DIRECTOR, reviewed(3, null)))
    const after = (await w.slots(brandId))[0]!
    expect(after.state).toBe('needs_decision')
    expect(after.reason).toBe(MESSAGE)
    expect(await copywriterJobs(brandId)).toBe(before)
  })

  it('makes the weekly tick skip the brand with a plain note on the plan screen', async () => {
    const { brandId } = await w.approvedBrief({ team: true })
    await w.q('update app.brand set auto_plan = true where id = $1', [brandId])
    w.jobs.now = () => TEST_NOW
    const result = await whileUnreleased(() => planDue(w.stack.appPool, w.jobs))
    expect(result.skipped).toEqual(expect.arrayContaining([{ brandId, code: 'agent_not_released' }]))
    const note = (await w.q('select auto_plan_note from app.brand where id = $1', [brandId]))[0]
      .auto_plan_note
    expect(note).toMatch(/^The writer is being updated/)
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
    // After the release the next tick plans and clears the note.
    const next = await planDue(w.stack.appPool, w.jobs)
    expect(next.planned).toBeGreaterThanOrEqual(1)
    expect(
      (await w.q('select auto_plan_note from app.brand where id = $1', [brandId]))[0].auto_plan_note,
    ).toBeNull()
  })
})
