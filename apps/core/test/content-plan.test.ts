import { copywriterInputSchema } from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { briefPlanOf, planWeekFor } from '../src/content/plan.ts'
import { releaseSwitch, setSwitch } from '../src/killswitch/service.ts'
import { COPYWRITER, contentWorld, WEEK, type ContentWorld } from './content-support.ts'

// Task 4 of M13: the Agency Head plans the week from the approved brief, once, and starts a copywriter job for
// each post; it refuses plainly when it cannot.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('plan')
}, 120_000)
afterAll(async () => w?.stack.close())

const plan = (brandId: string, weekStart = WEEK) =>
  planWeekFor(w.stack.appPool, w.jobs, { brandId, weekStart, actor: { kind: 'user', userId: w.ownerId } })
const refusal = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: { status: number; code: string }) => ({ status: e.status, code: e.code }),
  )

describe('planWeekFor', () => {
  it('plans the week: one slot and one copywriter job per post, all in production', async () => {
    const { brandId } = await w.approvedBrief()
    const made = await plan(brandId)
    expect(made).toMatchObject({ slots: 3, alreadyPlanned: false })

    const slots = await w.slots(brandId)
    expect(slots).toHaveLength(3)
    expect(slots.map((s) => s.state)).toEqual(['in_production', 'in_production', 'in_production'])
    expect(slots.map((s) => s.channel)).toEqual(['Instagram', 'Instagram', 'Instagram'])
    expect(slots.map((s) => s.day)).toEqual(['2026-12-08', '2026-12-09', '2026-12-11'])
    // The themes come round from the week number of the brief's plan (planWeek).
    expect(slots.map((s) => s.theme)).toEqual(['Process', 'People', 'Care'])

    const jobs = await w.jobsOf(brandId, COPYWRITER)
    expect(jobs).toHaveLength(3)
    expect(new Set(slots.map((s) => s.job_id))).toEqual(new Set(jobs.map((j) => j.jobId)))
    const input = copywriterInputSchema.parse(jobs.find((j) => j.jobId === slots[0]!.job_id)!.input)
    expect(input.slot).toEqual({
      channel: 'Instagram',
      day: '2026-12-08',
      theme: 'Process',
      topic: 'Process two',
    })
    expect(input.facts.map((f) => f.statement)).toEqual(['Open since 2019.'])
    expect(input.change).toBeNull()
    expect(input.examples).toEqual([])
    expect(input.voice).toBeNull()

    const plans = await w.q(
      'select week_start::text as week_start, created_by_kind from app.content_plan where brand_id = $1',
      [brandId],
    )
    expect(plans).toEqual([{ week_start: WEEK, created_by_kind: 'user' }])
    const runs = await w.q(`select agent, state from app.run where brand_id = $1 and agent = 'copywriter'`, [
      brandId,
    ])
    expect(runs).toHaveLength(3)
    const audited = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'content.week_planned'`,
      [brandId],
    )
    expect(audited).toHaveLength(1)
  })

  it('plans once: a second call, or the same week twice at once, makes no second plan or job', async () => {
    const { brandId } = await w.approvedBrief()
    const first = await plan(brandId)
    const again = await plan(brandId)
    expect(again).toEqual({
      planId: first.planId,
      slots: 3,
      alreadyPlanned: true,
      restarted: 0,
      planNote: null,
    })
    const both = await Promise.all([plan(brandId, '2026-12-14'), plan(brandId, '2026-12-14')])
    expect(both.map((b) => b.alreadyPlanned).sort()).toEqual([false, true])
    expect(both[0]!.planId).toBe(both[1]!.planId)
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(2)
    expect(await w.q('select 1 from app.content_plan_slot where brand_id = $1', [brandId])).toHaveLength(6)
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(6)
  })

  it('refuses without an approved brief: none at all, or one still waiting', async () => {
    const waiting = await w.withBrief()
    expect(await refusal(plan(waiting.brandId))).toEqual({ status: 409, code: 'no_brief' })
    const { brandId } = await w.fresh()
    expect(await refusal(plan(brandId))).toEqual({ status: 409, code: 'no_brief' })
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
  })

  it('refuses for a stopped brand, and plans again once it is released', async () => {
    const { brandId } = await w.approvedBrief()
    await setSwitch(w.stack.appPool, w.jobs, { brandId, scope: 'brand', target: null, actor: w.ownerId })
    expect(await refusal(plan(brandId))).toEqual({ status: 409, code: 'brand_stopped' })
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
    const released = await releaseSwitch(
      w.stack.appPool,
      { audit: w.jobs.audit },
      { brandId, scope: 'brand', target: null, actor: w.ownerId },
    )
    expect(released.released).toBe(true)
    expect(await plan(brandId)).toMatchObject({ slots: 3, alreadyPlanned: false })
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(1)
  })

  it.each(['closed', 'paused', 'offboarding'])(
    'refuses a brand that is %s, in plain words',
    async (status) => {
      const { brandId } = await w.approvedBrief()
      await w.q('update app.brand set status = $2 where id = $1', [brandId, status])
      try {
        const thrown = await plan(brandId).then(
          () => null,
          (e: { status: number; code: string; message: string }) => e,
        )
        expect(thrown).toMatchObject({
          status: 409,
          code: 'brand_not_active',
          message: 'This brand is not active.',
        })
      } finally {
        await w.q(`update app.brand set status = 'active' where id = $1`, [brandId])
      }
      expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
    },
  )

  it('plans a brand that is still onboarding: its brief is what ends onboarding', async () => {
    const { brandId } = await w.approvedBrief()
    await w.q(`update app.brand set status = 'onboarding' where id = $1`, [brandId])
    expect(await plan(brandId)).toMatchObject({ slots: 3, alreadyPlanned: false })
  })

  it('refuses a week that has already started, but plans the current week', async () => {
    const { brandId } = await w.approvedBrief()
    // The test clock is Friday 4 December 2026 in India: the current week began on Monday 30 November.
    expect(await refusal(plan(brandId, '2026-11-23'))).toEqual({ status: 400, code: 'week_start_invalid' })
    const thrown = await plan(brandId, '2026-11-23').then(
      () => null,
      (e: { message: string }) => e.message,
    )
    expect(thrown).toBe('That week has already started.')
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
    expect(await plan(brandId, '2026-11-30')).toMatchObject({ alreadyPlanned: false })
  })

  it('refuses when either content agent has no live release, writing nothing', async () => {
    const { brandId } = await w.approvedBrief()
    for (const agent of ['copywriter', 'creative_director']) {
      await w.q(`update app.agent_definition_version set live = false where agent = $1`, [agent])
      expect(await refusal(plan(brandId))).toEqual({ status: 503, code: 'agent_unavailable' })
      await w.q(`update app.agent_definition_version set live = true where agent = $1`, [agent])
    }
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
    expect(
      await w.q('select 1 from app.run where brand_id = $1 and agent = $2', [brandId, 'copywriter']),
    ).toHaveLength(0)
  })

  it('refuses a week that does not start on a Monday', async () => {
    const { brandId } = await w.approvedBrief()
    expect(await refusal(plan(brandId, '2026-12-08'))).toEqual({ status: 400, code: 'week_start_invalid' })
  })

  it('gives the copywriter the brand voice from the profile, and the rules in force', async () => {
    const { brandId } = await w.approvedBrief()
    await w.q(
      `insert into app.profile_item (brand_id, key, value, status) values ($1, 'tone_of_voice', '"Warm and plain"', 'found')`,
      [brandId],
    )
    await w.addRule(brandId, 'forbidden_word', 'cheapest')
    await plan(brandId)
    const jobs = await w.jobsOf(brandId, COPYWRITER)
    const input = copywriterInputSchema.parse(jobs[0]!.input)
    expect(input.voice).toBe('Warm and plain')
    expect(input.rules).toEqual([{ kind: 'forbidden_word', text: 'cheapest' }])
  })
})

describe('briefPlanOf', () => {
  it('reads the cadence and the themes back from the brief the owner approved', async () => {
    const { brandId, versionId } = await w.approvedBrief()
    const rows = await w.q('select payload_canonical from app.content_version where id = $1', [versionId])
    const found = briefPlanOf(JSON.parse(rows[0].payload_canonical))
    expect(found.cadence).toEqual([{ channel: 'Instagram', postsPerWeek: 3 }])
    expect(found.themes.map((t) => t.name)).toEqual(['Care', 'Proof', 'Process', 'People'])
    expect(found.themes[0]!.topics).toEqual(['Care one', 'Care two'])
    expect(brandId).toBeTruthy()
  })

  it('refuses a body that holds no plan', () => {
    expect(() => briefPlanOf({ body: [{ type: 'paragraph', text: 'Nothing here.' }] })).toThrow()
  })
})

describe('planWeekFor with a paused service', () => {
  it('plans nothing for a channel whose service the customer paused, and plans again once it is resumed', async () => {
    const { brandId } = await w.approvedBrief()
    await w.q(
      `insert into app.brand_service (brand_id, service_key, state) values ($1, 'meta', 'paused')
         on conflict (brand_id, service_key) do update set state = 'paused'`,
      [brandId],
    )
    expect(await refusal(plan(brandId))).toEqual({ status: 409, code: 'services_paused' })
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
    await w.q(`update app.brand_service set state = 'working' where brand_id = $1 and service_key = 'meta'`, [
      brandId,
    ])
    expect(await plan(brandId)).toMatchObject({ slots: 3, alreadyPlanned: false })
  })
})
