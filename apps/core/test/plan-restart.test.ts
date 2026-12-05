import { copywriterInputSchema } from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { markDead } from '../src/jobs/dead.ts'
import { planDue } from '../src/content/plan-due.ts'
import { planWeekFor } from '../src/content/plan.ts'
import {
  COPYWRITER,
  contentWorld,
  DIRECTOR,
  variant,
  written,
  WEEK,
  type ContentWorld,
} from './content-support.ts'

// Finding 1 of the M13 review: a copywriter or Creative Director job that dies leaves its slot needing a decision
// (with the true reason), and planning the same week again by hand writes those slots again.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('plan-restart')
}, 120_000)
afterAll(async () => w?.stack.close())

const actor = () => ({ kind: 'user' as const, userId: w.ownerId })
const plan = (brandId: string) =>
  planWeekFor(w.stack.appPool, w.jobs, { brandId, weekStart: WEEK, actor: actor() })
const kill = async (jobId: string) => {
  await w.q(`update pgboss.job set state = 'failed' where id = $1`, [jobId])
  await markDead(w.jobs, jobId)
}

describe('a writer that dies', () => {
  it('leaves the slot needing a decision, with the reason, when the copywriter job is dead', async () => {
    const { brandId } = await w.approvedBrief()
    await plan(brandId)
    const [first, second] = await w.slots(brandId)
    await kill(first!.job_id!)
    const after = await w.slots(brandId)
    expect(after[0]).toMatchObject({
      state: 'needs_decision',
      reason: 'The writer stopped before it finished.',
    })
    expect(after[1]!.state).toBe('in_production')
    expect(after[1]!.job_id).toBe(second!.job_id)
    const audited = await w.q(
      `select 1 from audit.log where brand_id = $1 and action = 'content.slot_failed'`,
      [brandId],
    )
    expect(audited).toHaveLength(1)
  })

  it('does the same when the Creative Director job dies', async () => {
    const { brandId, factId } = await w.approvedBrief()
    await plan(brandId)
    const [first] = await w.slots(brandId)
    await w.reply(
      first!.job_id!,
      COPYWRITER,
      written(variant([factId]), variant([factId], { caption: 'Coated once, shining for years.' })),
    )
    const director = (await w.slots(brandId))[0]!
    expect((await w.jobsOf(brandId, DIRECTOR)).map((j) => j.jobId)).toEqual([director.job_id])
    await kill(director.job_id!)
    expect((await w.slots(brandId))[0]).toMatchObject({
      state: 'needs_decision',
      reason: 'The writer stopped before it finished.',
    })
  })
})

describe('planning the same week again', () => {
  it('writes every stuck slot again, from a fresh start, and leaves the others alone', async () => {
    const { brandId } = await w.approvedBrief()
    const first = await plan(brandId)
    expect(first).toMatchObject({ alreadyPlanned: false, restarted: 0 })
    const before = await w.slots(brandId)
    await kill(before[0]!.job_id!)
    await w.q(
      `update app.content_plan_slot set state = 'needs_decision', reason = 'No post could be made.', attempt = 2
        where id = $1`,
      [before[1]!.id],
    )
    // The third slot's job is dead too, but its hook never ran (a slot still in production).
    await w.q('update app.job_control set dead_at = now() where job_id = $1', [before[2]!.job_id])

    const again = await plan(brandId)
    expect(again).toEqual({
      planId: first.planId,
      slots: 3,
      alreadyPlanned: true,
      restarted: 3,
      planNote: null,
    })
    const after = await w.slots(brandId)
    expect(after.map((s) => s.state)).toEqual(['in_production', 'in_production', 'in_production'])
    expect(after.map((s) => s.attempt)).toEqual([0, 0, 0])
    expect(after.every((s, i) => s.job_id !== before[i]!.job_id)).toBe(true)
    expect(after.every((s) => s.reason === null)).toBe(true)
    const jobs = await w.jobsOf(brandId, COPYWRITER)
    expect(jobs).toHaveLength(6)
    expect(copywriterInputSchema.parse(jobs.at(-1)!.input).change).toBeNull()

    // Nothing is stuck now: a third press restarts nothing.
    expect(await plan(brandId)).toMatchObject({ alreadyPlanned: true, restarted: 0 })
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(6)
  })

  it('does not restart a slot that is waiting for approval or still being written', async () => {
    const { brandId } = await w.approvedBrief()
    await plan(brandId)
    expect(await plan(brandId)).toMatchObject({ alreadyPlanned: true, restarted: 0 })
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(3)
  })

  it('is not done by the weekly tick: only the owner restarts a slot', async () => {
    const { brandId } = await w.approvedBrief()
    await plan(brandId)
    const [first] = await w.slots(brandId)
    await kill(first!.job_id!)
    await w.q('update app.brand set auto_plan = true where id = $1', [brandId])
    const done = await planDue(w.stack.appPool, w.jobs)
    expect(done.skipped.filter((s) => s.brandId === brandId)).toEqual([])
    // The tick plans the coming Monday (the week after WEEK's Friday is WEEK itself): same plan, nothing restarted.
    expect((await w.slots(brandId))[0]).toMatchObject({ state: 'needs_decision' })
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(3)
  })
})
