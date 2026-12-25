import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { comingMondayIst } from '../src/content/plan-due.ts'
import { setSwitch } from '../src/killswitch/service.ts'
import { COPYWRITER, contentWorld, DIRECTOR, reviewed, variant, WEEK, written } from './content-support.ts'
import type { ContentWorld } from './content-support.ts'

// Task 5 of M13: plan the week from the dashboard, read the plan, switch planning by itself on or off, and the
// weekly tick that plans for the brands that switched it on.

let w: ContentWorld
let realNow: () => Date
beforeAll(async () => {
  w = await contentWorld('plan-routes')
  realNow = w.jobs.now
}, 120_000)
afterEach(() => {
  w.jobs.now = realNow
})
afterAll(async () => w?.stack.close())

const path = (brandId: string, rest: string) => `/api/v1/brands/${brandId}/content${rest}`
const FRIDAY = new Date('2026-12-04T05:00:00Z') // 10:30 IST, Friday
const MONDAY = new Date('2026-12-07T05:00:00Z')
const SATURDAY_LATE_UTC = new Date('2026-12-05T20:00:00Z') // 01:30 IST on Sunday
const WEDNESDAY = new Date('2026-12-09T05:00:00Z')
const THURSDAY_EARLY_UTC = new Date('2026-12-09T19:00:00Z') // 00:30 IST on Thursday

const worker = (route: string, body: unknown = {}) =>
  fetch(`${w.stack.server.url}/api/v1${route}`, {
    method: 'POST',
    headers: { authorization: `Worker ${w.jobs.workerSecret}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const at = (date: Date) => {
  w.jobs.now = () => date
}
const planDue = async (date: Date) => {
  at(date)
  const reply = await worker('/worker/content/plan-due')
  expect(reply.status).toBe(200)
  return (await reply.json()) as {
    planned: number
    alreadyPlanned: number
    skipped: { brandId: string; code: string }[]
  }
}
const optIn = (brandId: string, on = true) =>
  w.q('update app.brand set auto_plan = $2 where id = $1', [brandId, on])

// The first slot of a planned week, taken to a post waiting for approval; returns what a decision needs.
async function toApproval(brandId: string, factId: string, index: number) {
  const slot = (await w.slots(brandId))[index]!
  await w.reply(
    slot.job_id!,
    COPYWRITER,
    written(
      variant([factId], { caption: `Caption ${index} A.` }),
      variant([factId], { caption: `Caption ${index} B.` }),
    ),
  )
  const director = (await w.slots(brandId))[index]!
  await w.reply(director.job_id!, DIRECTOR, reviewed(2, 0))
  const done = (await w.slots(brandId))[index]!
  expect(done.state).toBe('awaiting_approval')
  const row = (
    await w.q(
      `select i.id as item_id, v.id as version_id, v.hash from app.content_item i
         join app.content_version v on v.id = i.current_version_id where i.id = $1`,
      [done.content_item_id],
    )
  )[0]
  return {
    slotId: done.id,
    itemId: row.item_id as string,
    versionId: row.version_id as string,
    hash: row.hash,
  }
}

describe('POST /content/plan', () => {
  it('lets the owner plan a given Monday, and says so when it was already planned', async () => {
    const { brandId } = await w.approvedBrief()
    const first = await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    expect(first.status, JSON.stringify(first.json)).toBe(200)
    expect(first.json).toEqual({
      planId: expect.any(String),
      slots: 3,
      alreadyPlanned: false,
      restarted: 0,
      planNote: null,
    })
    const again = await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    expect(again.status).toBe(200)
    expect(again.json).toEqual({
      planId: first.json.planId,
      slots: 3,
      alreadyPlanned: true,
      restarted: 0,
      planNote: null,
    })
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(3)
  })

  it('plans the coming Monday in India time when no week is given', async () => {
    const { brandId } = await w.approvedBrief()
    at(FRIDAY)
    const reply = await w.owner.request('POST', path(brandId, '/plan'), { body: {} })
    expect(reply.status, JSON.stringify(reply.json)).toBe(200)
    const rows = await w.q(
      'select week_start::text as week_start from app.content_plan where brand_id = $1',
      [brandId],
    )
    expect(rows).toEqual([{ week_start: '2026-12-07' }])
  })

  it('refuses a weekStart that is not a Monday or not a date', async () => {
    const { brandId } = await w.approvedBrief()
    const notMonday = await w.owner.request('POST', path(brandId, '/plan'), {
      body: { weekStart: '2026-12-08' },
    })
    expect(notMonday.status).toBe(400)
    expect(notMonday.json.error.code).toBe('week_start_invalid')
    const junk = await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: 'next week' } })
    expect(junk.status).toBe(400)
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
  })

  it('gives a brand admin and an approver a 403 and plans nothing', async () => {
    const { brandId } = await w.approvedBrief({ team: true })
    for (const client of [w.admin, w.approver]) {
      const reply = await client.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
      expect(reply.status).toBe(403)
    }
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
  })

  it('refuses in plain words, with no internal name', async () => {
    const plain = (reply: { json: { error: { code: string; message: string } } }) => reply.json.error
    const noBrief = await w.fresh()
    const a = await w.owner.request('POST', path(noBrief.brandId, '/plan'), { body: { weekStart: WEEK } })
    expect(a.status).toBe(409)
    expect(plain(a)).toEqual({ code: 'no_brief', message: 'The strategy brief is not approved yet.' })

    const stopped = await w.approvedBrief()
    await setSwitch(w.stack.appPool, w.jobs, {
      brandId: stopped.brandId,
      scope: 'brand',
      target: null,
      actor: w.ownerId,
    })
    const b = await w.owner.request('POST', path(stopped.brandId, '/plan'), { body: { weekStart: WEEK } })
    expect(b.status).toBe(409)
    expect(plain(b)).toEqual({ code: 'brand_stopped', message: 'Everything is stopped for this brand.' })

    const ready = await w.approvedBrief()
    await w.q(`update app.agent_definition_version set live = false where agent = 'copywriter'`)
    const c = await w.owner.request('POST', path(ready.brandId, '/plan'), { body: { weekStart: WEEK } })
    await w.q(`update app.agent_definition_version set live = true where agent = 'copywriter'`)
    expect(c.status).toBe(503)
    expect(plain(c)).toEqual({
      code: 'agent_unavailable',
      message: 'The writing agents are not released yet.',
    })

    const noFacts = await w.approvedBrief()
    await w.q(`update app.verified_fact set status = 'expired' where brand_id = $1`, [noFacts.brandId])
    const d = await w.owner.request('POST', path(noFacts.brandId, '/plan'), { body: { weekStart: WEEK } })
    expect(d.status).toBe(409)
    expect(plain(d).code).toBe('facts_needed')
    expect(plain(d).message).toMatch(/fact/i)
  })
})

describe('GET /content/plan', () => {
  it('is empty before anything is planned', async () => {
    const { brandId } = await w.approvedBrief()
    const reply = await w.owner.request('GET', path(brandId, '/plan'))
    expect(reply.status).toBe(200)
    expect(reply.json).toEqual({ autoPlan: false, autoPlanNote: null, plans: [] })
  })

  it('lists the weeks newest first, with each slot in plain fields, and lets members read it', async () => {
    const { brandId } = await w.approvedBrief({ team: true })
    await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: '2026-12-14' } })
    for (const client of [w.owner, w.admin, w.approver]) {
      const reply = await client.request('GET', path(brandId, '/plan'))
      expect(reply.status).toBe(200)
      expect(reply.json.plans.map((p: { weekStart: string }) => p.weekStart)).toEqual(['2026-12-14', WEEK])
    }
    const reply = await w.owner.request('GET', path(brandId, '/plan'))
    expect(Object.keys(reply.json.plans[0]).sort()).toEqual([
      'canReplan',
      'id',
      'planNote',
      'slots',
      'weekStart',
    ])
    const slots = reply.json.plans[1].slots
    expect(slots).toHaveLength(3)
    expect(slots[0]).toEqual({
      id: expect.any(String),
      channel: 'Instagram',
      day: '2026-12-08',
      theme: 'Process',
      topic: 'Process two',
      state: 'in_production',
      reason: null,
      itemId: null,
    })
    expect(slots.map((s: { day: string }) => s.day)).toEqual(['2026-12-08', '2026-12-09', '2026-12-11'])
  })

  it('shows only the last 8 weeks', async () => {
    const { brandId } = await w.approvedBrief()
    for (let i = 0; i < 9; i += 1) {
      const start = new Date(Date.UTC(2026, 9, 5 + 7 * i)).toISOString().slice(0, 10)
      await w.q('insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, $2, $3)', [
        brandId,
        start,
        'system',
      ])
    }
    const reply = await w.owner.request('GET', path(brandId, '/plan'))
    expect(reply.json.plans).toHaveLength(8)
    expect(reply.json.plans[0].weekStart).toBe('2026-11-30')
  })

  it('does not show another brand its plan', async () => {
    const a = await w.approvedBrief({ team: true })
    const b = await w.approvedBrief()
    await w.owner.request('POST', path(a.brandId, '/plan'), { body: { weekStart: WEEK } })
    const reply = await w.owner.request('GET', path(b.brandId, '/plan'))
    expect(reply.json.plans).toEqual([])
  })

  it('derives what the owner decided: approved, turned down, or no longer possible', async () => {
    const { brandId, factId } = await w.approvedBrief()
    await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    const approved = await toApproval(brandId, factId, 0)
    const turnedDown = await toApproval(brandId, factId, 1)
    const stale = await toApproval(brandId, factId, 2)
    const waitingNow = await w.owner.request('GET', path(brandId, '/plan'))
    expect(waitingNow.json.plans[0].slots.map((s: { state: string }) => s.state)).toEqual([
      'awaiting_approval',
      'awaiting_approval',
      'awaiting_approval',
    ])
    expect(waitingNow.json.plans[0].slots[0].itemId).toBe(approved.itemId)

    const ok = await w.owner.request(
      'POST',
      path(brandId, `/${approved.itemId}/versions/${approved.versionId}/approve`),
      { body: { hash: approved.hash, hash_scheme: 'cv1' } },
    )
    expect(ok.status, JSON.stringify(ok.json)).toBe(201)
    const no = await w.owner.request(
      'POST',
      path(brandId, `/${turnedDown.itemId}/versions/${turnedDown.versionId}/reject`),
      { body: { reason: 'Not this week.' } },
    )
    expect(no.status, JSON.stringify(no.json)).toBe(201)
    await w.q(`update app.content_version_state set state = 'invalidated' where content_version_id = $1`, [
      stale.versionId,
    ])

    const reply = await w.owner.request('GET', path(brandId, '/plan'))
    const [a, b, c] = reply.json.plans[0].slots
    expect(a).toMatchObject({ state: 'approved', reason: null, itemId: approved.itemId })
    expect(b).toMatchObject({ state: 'rejected', itemId: turnedDown.itemId })
    expect(c).toMatchObject({ state: 'needs_decision', itemId: stale.itemId })
    expect(c.reason).toMatch(/^[A-Z].*\.$/)
    expect(c.reason).not.toMatch(/invalidated|_/)
  })

  it('says the writer stopped when a slot is still in production but its job is dead', async () => {
    const { brandId } = await w.approvedBrief()
    await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    const [first] = await w.slots(brandId)
    await w.q('update app.job_control set dead_at = now() where job_id = $1', [first!.job_id])
    const reply = await w.owner.request('GET', path(brandId, '/plan'))
    const slots = reply.json.plans[0].slots
    expect(slots[0]).toMatchObject({
      state: 'needs_decision',
      reason: 'The writer stopped before it finished. Plan the week again.',
    })
    expect(slots[1].state).toBe('in_production')
  })
})

describe('GET /content/plan: a held or cancelled writer', () => {
  it('shows a slot whose writer was held by a kill switch as held (not stopped), and in production again once released', async () => {
    const { brandId } = await w.approvedBrief()
    await setSwitch(w.stack.appPool, w.jobs, {
      brandId,
      scope: 'agent',
      target: 'copywriter',
      actor: w.ownerId,
    })
    await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    const held = (await w.owner.request('GET', path(brandId, '/plan'))).json.plans[0].slots
    expect(held.map((s: { state: string }) => s.state)).toEqual(['held', 'held', 'held'])
    expect(held[0].reason).toBe('Stopped by the kill switch.')
    await w.q('update app.job_control set held = false where brand_id = $1', [brandId])
    const freed = (await w.owner.request('GET', path(brandId, '/plan'))).json.plans[0].slots
    expect(freed[0]).toMatchObject({ state: 'in_production', reason: null })
  })

  it('says a cancelled writer was stopped, and asks for the week to be planned again', async () => {
    const { brandId } = await w.approvedBrief()
    await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    const [first] = await w.slots(brandId)
    await w.q('update app.job_control set cancel_requested = true where job_id = $1', [first!.job_id])
    const slots = (await w.owner.request('GET', path(brandId, '/plan'))).json.plans[0].slots
    expect(slots[0]).toMatchObject({ state: 'needs_decision' })
    expect(slots[0].reason).toMatch(/stopped/i)
    expect(slots[0].reason).not.toMatch(/_/)
  })

  it('refuses a week that has already started with 400 week_start_invalid', async () => {
    const { brandId } = await w.approvedBrief()
    const reply = await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: '2026-11-23' } })
    expect(reply.status).toBe(400)
    expect(reply.json.error).toMatchObject({
      code: 'week_start_invalid',
      message: 'That week has already started.',
    })
  })
})

describe('GET /content/:itemId for a post', () => {
  it('returns the version provenance (alternatives and the picture) so the screen can show them', async () => {
    const { brandId, factId } = await w.approvedBrief()
    await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    const post = await toApproval(brandId, factId, 0)
    const reply = await w.owner.request('GET', path(brandId, `/${post.itemId}`))
    expect(reply.status).toBe(200)
    const provenance = reply.json.versions[0].provenance
    expect(provenance.source).toBe('copywriter')
    expect(provenance.alternatives).toHaveLength(1)
    expect(provenance.visual_svg).toBeUndefined()
    expect(provenance.picture).toBe(true)
    expect(provenance.facts).toHaveLength(1)
    expect(provenance.facts[0]).toMatchObject({ id: factId, statement: expect.any(String) })
  })
})

describe('GET /content/:itemId: the check results of a post', () => {
  it('returns each score with its number, and each blocking check with none', async () => {
    const { brandId, factId } = await w.approvedBrief()
    await w.owner.request('POST', path(brandId, '/plan'), { body: { weekStart: WEEK } })
    const post = await toApproval(brandId, factId, 0)
    const reply = await w.owner.request('GET', path(brandId, `/${post.itemId}`))
    const checks = reply.json.versions[0].checks as {
      name: string
      kind: string
      passed: boolean | null
      score: number | null
    }[]
    const scores = checks.filter((c) => c.kind === 'score')
    expect(scores.map((c) => c.name).sort()).toEqual([
      'brand_voice',
      'call_to_action',
      'clarity',
      'fit_for_platform',
      'originality',
      'visual_quality',
    ])
    expect(scores.every((c) => Number.isInteger(c.score) && c.score! >= 1 && c.score! <= 5)).toBe(true)
    expect(scores.every((c) => c.passed === null)).toBe(true)
    const blocking = checks.filter((c) => c.kind === 'blocking')
    expect(blocking).toHaveLength(4)
    expect(blocking.every((c) => c.score === null && c.passed === true)).toBe(true)
  })
})

describe('PUT /content/auto-plan', () => {
  it('lets the owner switch it on and off, audited, and GET shows it', async () => {
    const { brandId } = await w.approvedBrief()
    const on = await w.owner.request('PUT', path(brandId, '/auto-plan'), { body: { enabled: true } })
    expect(on.status, JSON.stringify(on.json)).toBe(200)
    expect(on.json).toEqual({ autoPlan: true })
    expect((await w.owner.request('GET', path(brandId, '/plan'))).json.autoPlan).toBe(true)
    const off = await w.owner.request('PUT', path(brandId, '/auto-plan'), { body: { enabled: false } })
    expect(off.json).toEqual({ autoPlan: false })
    const audited = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'content.auto_plan_set' order by seq`,
      [brandId],
    )
    expect(audited.map((a) => a.detail.enabled)).toEqual([true, false])
  })

  it('is for the owner alone, and takes a boolean only', async () => {
    const { brandId } = await w.approvedBrief({ team: true })
    for (const client of [w.admin, w.approver]) {
      const reply = await client.request('PUT', path(brandId, '/auto-plan'), { body: { enabled: true } })
      expect(reply.status).toBe(403)
    }
    const bad = await w.owner.request('PUT', path(brandId, '/auto-plan'), { body: { enabled: 'yes' } })
    expect(bad.status).toBe(400)
    expect((await w.q('select auto_plan from app.brand where id = $1', [brandId]))[0].auto_plan).toBe(false)
  })
})

describe('POST /worker/content/plan-due', () => {
  it('needs the worker secret', async () => {
    const anonymous = await fetch(`${w.stack.server.url}/api/v1/worker/content/plan-due`, { method: 'POST' })
    expect(anonymous.status).toBeGreaterThanOrEqual(401)
  })

  it('plans an opted-in brand on a Friday, once, and leaves the others alone', async () => {
    const on = await w.approvedBrief()
    const off = await w.approvedBrief()
    await optIn(on.brandId)
    const first = await planDue(FRIDAY)
    expect(first.planned).toBeGreaterThanOrEqual(1)
    expect(first.skipped.filter((s) => s.brandId === on.brandId)).toEqual([])
    const plans = await w.q(
      'select week_start::text as week_start, created_by_kind from app.content_plan where brand_id = $1',
      [on.brandId],
    )
    expect(plans).toEqual([{ week_start: '2026-12-07', created_by_kind: 'system' }])
    expect(await w.jobsOf(on.brandId, COPYWRITER)).toHaveLength(3)
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [off.brandId])).toHaveLength(0)
    const audited = await w.q(
      `select actor_kind from audit.log where brand_id = $1 and action = 'content.week_planned'`,
      [on.brandId],
    )
    expect(audited.map((a) => a.actor_kind)).toEqual(['system'])
    await optIn(on.brandId, false)
  })

  it('is idempotent: a second tick makes no second plan or job', async () => {
    const { brandId } = await w.approvedBrief()
    await optIn(brandId)
    await planDue(FRIDAY)
    const again = await planDue(FRIDAY)
    expect(again.alreadyPlanned).toBeGreaterThanOrEqual(1)
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(1)
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(3)
    await optIn(brandId, false)
  })

  it('plans only from Thursday to Sunday in India time', async () => {
    const { brandId } = await w.approvedBrief()
    await optIn(brandId)
    for (const date of [MONDAY, WEDNESDAY]) {
      const done = await planDue(date)
      expect(done).toMatchObject({ planned: 0, alreadyPlanned: 0, skipped: [] })
    }
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(0)
    // 19:00 UTC on Wednesday is already 00:30 on Thursday in India.
    await planDue(THURSDAY_EARLY_UTC)
    expect(await w.q('select week_start::text from app.content_plan where brand_id = $1', [brandId])).toEqual(
      [{ week_start: '2026-12-14' }],
    )
    await optIn(brandId, false)
  })

  it('plans on a Sunday in India time that is still Saturday in UTC', async () => {
    const { brandId } = await w.approvedBrief()
    await optIn(brandId)
    await planDue(SATURDAY_LATE_UTC)
    expect(await w.q('select week_start::text from app.content_plan where brand_id = $1', [brandId])).toEqual(
      [{ week_start: '2026-12-07' }],
    )
    await optIn(brandId, false)
  })

  it('counts a refused brand as skipped with its code and still plans the others', async () => {
    const stopped = await w.approvedBrief()
    const bare = await w.fresh()
    const fine = await w.approvedBrief()
    for (const id of [stopped.brandId, bare.brandId, fine.brandId]) await optIn(id)
    await setSwitch(w.stack.appPool, w.jobs, {
      brandId: stopped.brandId,
      scope: 'brand',
      target: null,
      actor: w.ownerId,
    })
    const done = await planDue(FRIDAY)
    expect(done.skipped).toEqual(
      expect.arrayContaining([
        { brandId: stopped.brandId, code: 'brand_stopped' },
        { brandId: bare.brandId, code: 'no_brief' },
      ]),
    )
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [fine.brandId])).toHaveLength(1)
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [stopped.brandId])).toHaveLength(0)
    for (const id of [stopped.brandId, bare.brandId, fine.brandId]) await optIn(id, false)
  })
})

describe('comingMondayIst', () => {
  it('is the next Monday strictly after today in India time', () => {
    expect(comingMondayIst(FRIDAY)).toBe('2026-12-07')
    expect(comingMondayIst(MONDAY)).toBe('2026-12-14')
    expect(comingMondayIst(new Date('2026-12-06T10:00:00Z'))).toBe('2026-12-07') // Sunday
    expect(comingMondayIst(SATURDAY_LATE_UTC)).toBe('2026-12-07') // Sunday in India, Saturday in UTC
    expect(comingMondayIst(new Date('2026-12-06T19:00:00Z'))).toBe('2026-12-14') // Monday 00:30 in India
  })
})
