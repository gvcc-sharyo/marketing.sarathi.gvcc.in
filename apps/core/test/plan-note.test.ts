import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { planDue } from '../src/content/plan-due.ts'
import { contentWorld, TEST_NOW, type ContentWorld } from './content-support.ts'
import { contentPath } from './post-support.ts'

// Task 5 of M14: why the weekly plan did not run (R-deferred "refusals of the weekly tick are logged but not shown"),
// and the note for two posts of one day and topic that became one.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('plan-note')
}, 120_000)
afterAll(async () => w?.stack.close())

const noteOf = async (brandId: string) =>
  (await w.q('select auto_plan_note from app.brand where id = $1', [brandId]))[0].auto_plan_note as
    string | null
const optIn = (brandId: string) => w.q('update app.brand set auto_plan = true where id = $1', [brandId])

describe('the weekly tick and its note', () => {
  it('writes a plain reason when it refuses a brand, and clears it when it plans', async () => {
    const bare = await w.fresh({ team: true })
    await optIn(bare.brandId)
    w.jobs.now = () => TEST_NOW
    const first = await planDue(w.stack.appPool, w.jobs)
    expect(first.skipped).toEqual(expect.arrayContaining([{ brandId: bare.brandId, code: 'no_brief' }]))
    expect(await noteOf(bare.brandId)).toBe(
      'The strategy brief is not approved yet, so the week was not planned.',
    )
    const shown = await w.owner.request('GET', contentPath(bare.brandId, '/plan'))
    expect(shown.json.autoPlanNote).toBe(
      'The strategy brief is not approved yet, so the week was not planned.',
    )

    // The brief is approved: the next tick plans, and the note goes.
    const made = await w.approvedBrief({ team: true })
    await optIn(made.brandId)
    await w.q('update app.brand set auto_plan_note = $2 where id = $1', [made.brandId, 'An old note.'])
    const second = await planDue(w.stack.appPool, w.jobs)
    expect(second.planned).toBeGreaterThanOrEqual(1)
    expect(await noteOf(made.brandId)).toBeNull()
    // And a tick that finds the week planned clears it too.
    await w.q('update app.brand set auto_plan_note = $2 where id = $1', [made.brandId, 'Another.'])
    await planDue(w.stack.appPool, w.jobs)
    expect(await noteOf(made.brandId)).toBeNull()
  })

  it('says it in words for each refusal, and writes nothing on a day it does not plan', async () => {
    const stopped = await w.approvedBrief({ team: true })
    await optIn(stopped.brandId)
    await w.q(
      `insert into app.kill_switch (brand_id, scope, active, set_by) values ($1, 'brand', true, $2)`,
      [stopped.brandId, w.ownerId],
    )
    const noFacts = await w.approvedBrief({ team: true })
    await w
      .q(`update app.verified_fact set status = 'retired' where brand_id = $1`, [noFacts.brandId])
      .catch(() => undefined)
    await optIn(noFacts.brandId)
    w.jobs.now = () => TEST_NOW
    await planDue(w.stack.appPool, w.jobs)
    expect(await noteOf(stopped.brandId)).toBe(
      'Everything is stopped for this brand, so the week was not planned.',
    )
    // Wednesday: not a planning day, the note stays as it was.
    w.jobs.now = () => new Date('2026-12-09T05:00:00Z')
    await w.q('update app.brand set auto_plan_note = $2 where id = $1', [stopped.brandId, 'Kept.'])
    await planDue(w.stack.appPool, w.jobs)
    expect(await noteOf(stopped.brandId)).toBe('Kept.')
    w.jobs.now = () => TEST_NOW
  })
})

describe('who else clears the note, and the audit of the tick', () => {
  const setNote = (brandId: string, note: string) =>
    w.q('update app.brand set auto_plan_note = $2 where id = $1', [brandId, note])

  it('a person planning the week from Content clears it', async () => {
    const made = await w.approvedBrief({ team: true })
    await setNote(made.brandId, 'The strategy brief is not approved yet, so the week was not planned.')
    const planned = await w.owner.request('POST', contentPath(made.brandId, '/plan'), {
      body: { weekStart: '2026-12-07' },
    })
    expect(planned.status, JSON.stringify(planned.json)).toBe(200)
    expect(await noteOf(made.brandId)).toBeNull()
    expect((await w.owner.request('GET', contentPath(made.brandId, '/today'))).json.autoPlanNote).toBeNull()
  })

  it('switching planning off, or on, clears it: an old reason is not shown beside a new choice', async () => {
    const made = await w.fresh({ team: true })
    for (const enabled of [false, true]) {
      await setNote(made.brandId, 'An old reason.')
      const reply = await w.owner.request('PUT', contentPath(made.brandId, '/auto-plan'), {
        body: { enabled },
      })
      expect(reply.status).toBe(200)
      expect(await noteOf(made.brandId)).toBeNull()
    }
  })

  it('the tick audits a note it writes or clears, and nothing when the note stays as it was', async () => {
    const bare = await w.fresh({ team: true })
    await optIn(bare.brandId)
    w.jobs.now = () => TEST_NOW
    const entries = () =>
      w.q(
        `select detail from audit.log where brand_id = $1 and action = 'content.auto_plan_note_set' order by seq`,
        [bare.brandId],
      )
    await planDue(w.stack.appPool, w.jobs)
    expect(await entries()).toEqual([
      { detail: { note: 'The strategy brief is not approved yet, so the week was not planned.' } },
    ])
    // The same refusal again changes nothing, so writes nothing.
    await planDue(w.stack.appPool, w.jobs)
    expect(await entries()).toHaveLength(1)
  })
})

describe('two posts of one channel, day and topic', () => {
  // A brief that asks for 21 posts a week, whose themes' two topics read the same: several land on one day with one topic.
  async function collidingBrand() {
    const made = await w.fresh({ team: true })
    await w.settle(made.brandId)
    const { jobId } = await w.started(made.brandId)
    const reply = w.result([made.factId])
    reply.brief!.cadence = [{ channel: 'Instagram', postsPerWeek: 21 }]
    reply.brief!.themes = ['Care', 'Proof', 'Process', 'People'].map((name) => ({
      name,
      why: `${name} builds trust.`,
      topics: [`${name} one`, `${name} one`],
    }))
    await w.post(jobId, reply)
    const brief = await w.currentBrief(made.brandId)
    const approved = await w.owner.request(
      'POST',
      w.contentApi(made.brandId, `/${brief.itemId}/versions/${brief.versionId}/approve`),
      { body: { hash: brief.hash, hash_scheme: 'cv1' } },
    )
    expect(approved.status, JSON.stringify(approved.json)).toBe(201)
    return made.brandId
  }

  it('reports that they were made one, on the plan reply and when the plan is read', async () => {
    const brandId = await collidingBrand()
    const planned = await w.owner.request('POST', contentPath(brandId, '/plan'), {
      body: { weekStart: '2026-12-07' },
    })
    expect(planned.status, JSON.stringify(planned.json)).toBe(200)
    expect(planned.json.slots).toBeLessThan(21)
    expect(planned.json.planNote).toMatch(/^(Two posts about \w+ one on \w+day were made one\. ?)+$/)
    const read = await w.owner.request('GET', contentPath(brandId, '/plan'))
    expect(read.json.plans[0].planNote).toBe(planned.json.planNote)
  })

  it('says nothing for a week with no collision', async () => {
    const made = await w.approvedBrief({ team: true })
    const planned = await w.owner.request('POST', contentPath(made.brandId, '/plan'), {
      body: { weekStart: '2026-12-07' },
    })
    expect(planned.json.planNote).toBeNull()
    expect(
      (await w.owner.request('GET', contentPath(made.brandId, '/plan'))).json.plans[0].planNote,
    ).toBeNull()
  })
})
