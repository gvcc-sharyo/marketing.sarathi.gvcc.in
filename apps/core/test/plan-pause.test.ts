import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { planDue } from '../src/content/plan-due.ts'
import { planWeekFor } from '../src/content/plan.ts'
import { contentWorld, TEST_NOW, WEEK, type ContentWorld } from './content-support.ts'
import { contentPath } from './post-support.ts'

// A rule of the kind "pause dates" ("Publish nothing on Tuesdays") is binding at planning time: no slot is planned
// on a day it rules out. The planner (planWeek) is plain code with no rules input and the strategist's brief holds
// only a cadence and themes, so before this nothing kept a slot off a paused day (it put the first post on Tuesday).

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('plan-pause')
}, 120_000)
afterAll(async () => w?.stack.close())

const plan = (brandId: string) =>
  planWeekFor(w.stack.appPool, w.jobs, {
    brandId,
    weekStart: WEEK,
    actor: { kind: 'user', userId: w.ownerId },
  })
const refusal = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: { status: number; code: string }) => ({ status: e.status, code: e.code }),
  )

describe('pause dates at planning time', () => {
  it('plans no slot on a day the pause rule rules out, and says what moved', async () => {
    const { brandId } = await w.approvedBrief()
    await w.addRule(brandId, 'pause_dates', 'Publish nothing on Tuesdays')
    const made = await plan(brandId)
    expect(made.slots).toBe(3)
    const slots = await w.slots(brandId)
    expect(slots.map((s) => s.day)).not.toContain('2026-12-08')
    expect(slots.map((s) => s.day)).toEqual(['2026-12-09', '2026-12-09', '2026-12-11'])
    expect(made.planNote).toContain('was moved from Tuesday 8 December to Wednesday 9 December')
    // Every slot still has its writer.
    expect(slots.map((s) => s.state)).toEqual(['in_production', 'in_production', 'in_production'])
  })

  it('does not read a spurious note when the plan is read back', async () => {
    const { brandId } = await w.approvedBrief()
    await w.addRule(brandId, 'pause_dates', 'Publish nothing on Tuesdays')
    await plan(brandId)
    const shown = await w.owner.request('GET', contentPath(brandId, '/plan'))
    expect(shown.json.plans[0].planNote).toBeNull()
    expect(shown.json.plans[0].slots.map((s: { day: string }) => s.day)).not.toContain('2026-12-08')
  })

  it('ignores a rule that was switched off, and a rule of another brand', async () => {
    const { brandId } = await w.approvedBrief()
    await w.addRule(brandId, 'pause_dates', 'Publish nothing on Tuesdays')
    await w.q(`update app.safety_rule set active = false where brand_id = $1`, [brandId])
    const other = await w.approvedBrief()
    await w.addRule(other.brandId, 'pause_dates', 'Publish nothing on Tuesdays')
    await plan(brandId)
    expect((await w.slots(brandId)).map((s) => s.day)).toEqual(['2026-12-08', '2026-12-09', '2026-12-11'])
  })

  it('keeps a slot off a paused date too (a date range, not only a weekday)', async () => {
    const { brandId } = await w.approvedBrief()
    await w.addRule(brandId, 'pause_dates', 'Nothing from 8 to 9 December')
    await plan(brandId)
    expect((await w.slots(brandId)).map((s) => s.day)).toEqual(['2026-12-07', '2026-12-10', '2026-12-11'])
  })

  it('the weekly tick keeps to it too', async () => {
    const { brandId } = await w.approvedBrief()
    await w.addRule(brandId, 'pause_dates', 'Publish nothing on Tuesdays')
    await w.q('update app.brand set auto_plan = true where id = $1', [brandId])
    w.jobs.now = () => TEST_NOW
    await planDue(w.stack.appPool, w.jobs)
    expect((await w.slots(brandId)).map((s) => s.day)).not.toContain('2026-12-08')
  })

  it('refuses a week whose working days are all paused, and plans nothing', async () => {
    const { brandId } = await w.approvedBrief()
    await w.addRule(brandId, 'pause_dates', 'Pause from 7 December to 11 December')
    expect(await refusal(plan(brandId))).toEqual({ status: 409, code: 'week_paused' })
    expect(await w.slots(brandId)).toEqual([])
    const plans = await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])
    expect(plans).toEqual([])
  })

  it('says so, and still plans, when a pause rule cannot be read as dates', async () => {
    const { brandId } = await w.approvedBrief()
    await w.addRule(brandId, 'pause_dates', 'Pause during Diwali')
    const made = await plan(brandId)
    expect(made.slots).toBe(3)
    expect(made.planNote).toContain('"Pause during Diwali" could not be read as dates')
  })
})
