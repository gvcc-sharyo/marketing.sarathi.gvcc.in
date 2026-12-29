import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sleep } from '@mkt/test-support'
import { planWeekFor } from '../src/content/plan.ts'
import { releaseSwitch, setSwitch } from '../src/killswitch/service.ts'
import { COPYWRITER, contentWorld, TEST_NOW, WEEK, type ContentWorld } from './content-support.ts'
import { contentPath, viewerOf } from './post-support.ts'

// Planning a week again (R95 to R101): when every slot of a week is stopped, the owner may plan it again. The new
// slots use the facts and rules in force now, never repeat a topic the owner stopped, and the stopped slots stay.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('plan-again')
}, 120_000)
afterAll(async () => {
  w.jobs.now = () => TEST_NOW
  await w?.stack.close()
})

const code = (reply: { json: { error: { code: string } } }) => reply.json.error.code
const replan = (brandId: string, client: ContentWorld['owner'] = w.owner) =>
  client.request('POST', contentPath(brandId, '/plan/replan'), { body: { weekStart: WEEK } })
const stop = (brandId: string, slotId: string) =>
  w.owner.request('POST', contentPath(brandId, `/slots/${slotId}/stop`), { body: {} })
async function plannedAndStopped() {
  const made = await w.approvedBrief({ team: true })
  await planWeekFor(w.stack.appPool, w.jobs, {
    brandId: made.brandId,
    weekStart: WEEK,
    actor: { kind: 'user', userId: w.ownerId },
  })
  for (const s of await w.slots(made.brandId)) expect((await stop(made.brandId, s.id)).status).toBe(200)
  return made
}

describe('plan the week again', () => {
  it('writes new slots on new topics, keeps the stopped ones, and audits it as a re-plan', async () => {
    const { brandId } = await plannedAndStopped()
    const before = await w.slots(brandId)
    const reply = await replan(brandId)
    expect(reply.status, JSON.stringify(reply.json)).toBe(200)
    expect(reply.json).toMatchObject({ slots: 3, replanned: true })
    const after = await w.slots(brandId)
    expect(after).toHaveLength(6)
    for (const old of before) expect(after.find((s) => s.id === old.id)!.state).toBe('stopped')
    const fresh = after.filter((s) => !before.some((b) => b.id === s.id))
    expect(fresh.map((s) => s.state)).toEqual(['in_production', 'in_production', 'in_production'])
    for (const s of fresh) expect(before.map((b) => b.topic)).not.toContain(s.topic)
    expect(await w.q('select 1 from app.content_plan where brand_id = $1', [brandId])).toHaveLength(1)
    const audited = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'content.week_replanned'`,
      [brandId],
    )
    expect(audited).toHaveLength(1)
    expect(audited[0].detail).toMatchObject({ replan: true, slots: 3 })
  })

  it('marks a post it replaces as stopped, so no count includes it twice', async () => {
    const { brandId } = await plannedAndStopped()
    const [first] = await w.slots(brandId)
    await w.q(`update app.content_plan_slot set state = 'needs_decision', reason = 'x' where id = $1`, [
      first!.id,
    ])
    expect((await replan(brandId)).status).toBe(200)
    const [old] = await w.q('select state, reason from app.content_plan_slot where id = $1', [first!.id])
    expect(old).toEqual({ state: 'stopped', reason: 'Replaced when the week was planned again.' })
  })

  it('starts the writers on the facts in force now', async () => {
    const { brandId } = await plannedAndStopped()
    await w.addFact(brandId, 'Every car gets a free check after a week.')
    await replan(brandId)
    const jobs = await w.jobsOf(brandId, COPYWRITER)
    const last = jobs.at(-1)!.input as { facts: { statement: string }[] }
    expect(last.facts.map((f) => f.statement)).toContain('Every car gets a free check after a week.')
  })

  it('refuses a second press: the new slots are live, so the week is no longer ready to plan again', async () => {
    const { brandId } = await plannedAndStopped()
    expect((await replan(brandId)).status).toBe(200)
    const second = await replan(brandId)
    expect(second.status).toBe(409)
    expect(code(second)).toBe('not_replannable')
    expect(await w.slots(brandId)).toHaveLength(6)
  })

  it('lets only one of two presses at once through', async () => {
    const { brandId } = await plannedAndStopped()
    const both = await Promise.all([replan(brandId), replan(brandId)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await w.slots(brandId)).toHaveLength(6)
  })

  it('is refused with 409 when any slot is still live', async () => {
    const { brandId } = await plannedAndStopped()
    const slots = await w.slots(brandId)
    await w.q(`update app.content_plan_slot set state = 'awaiting_approval' where id = $1`, [slots[0]!.id])
    const refused = await replan(brandId)
    expect(refused.status).toBe(409)
    expect(code(refused)).toBe('not_replannable')
    expect(refused.json.error.message).toBe(
      'Some posts of this week are still being written, waiting for you, approved or sent. Stop them first.',
    )
    expect(await w.slots(brandId)).toHaveLength(3)
  })

  it.each(['planned', 'in_production', 'awaiting_approval', 'approved'])(
    'is refused when a slot is %s',
    async (state) => {
      const { brandId } = await plannedAndStopped()
      const [slot] = await w.slots(brandId)
      await w.q(`update app.content_plan_slot set state = $2 where id = $1`, [slot!.id, state])
      // Stopping asked its writer to stop; a slot that is being written has a writer that is still going.
      await w.q('update app.job_control set cancel_requested = false where job_id = $1', [slot!.job_id])
      expect(code(await replan(brandId))).toBe('not_replannable')
    },
  )

  it('is refused for a week with no plan', async () => {
    const { brandId } = await w.approvedBrief({ team: true })
    const refused = await replan(brandId)
    expect(refused.status).toBe(409)
    expect(code(refused)).toBe('not_replannable')
  })

  it('is refused for an approver, who may not plan the week either', async () => {
    const { brandId } = await plannedAndStopped()
    const viewer = await viewerOf(w, brandId, 'plan-again-viewer')
    expect((await replan(brandId, viewer)).status).toBe(403)
  })

  it('is refused under the kill switch, with a closed brand, and with no approved brief', async () => {
    const stopped = await plannedAndStopped()
    const input = { brandId: stopped.brandId, scope: 'brand', target: null, actor: w.ownerId } as const
    await setSwitch(w.stack.appPool, w.jobs, input)
    expect(code(await replan(stopped.brandId))).toBe('brand_stopped')
    await releaseSwitch(w.stack.appPool, w.jobs, input)

    const closed = await plannedAndStopped()
    await w.q(`update app.brand set status = 'closed' where id = $1`, [closed.brandId])
    expect(code(await replan(closed.brandId))).toBe('brand_not_active')

    const noBrief = await plannedAndStopped()
    await w.q(
      `update app.content_version_state set state = 'superseded'
        where content_version_id = $1`,
      [noBrief.versionId],
    )
    expect(code(await replan(noBrief.brandId))).toBe('no_brief')
  })

  it('says so when every topic of the brief was already tried and stopped', async () => {
    const { brandId } = await plannedAndStopped()
    await w.q(
      `insert into app.content_plan_slot (brand_id, plan_id, channel, day, theme, topic, state)
       select s.brand_id, s.plan_id, s.channel, '2026-12-12', 'x', t, 'stopped'
         from (select * from app.content_plan_slot where brand_id = $1 limit 1) s,
              unnest(array['Care one','Care two','Proof one','Proof two','Process one','Process two','People one','People two']) t`,
      [brandId],
    )
    const refused = await replan(brandId)
    expect(refused.status).toBe(409)
    expect(code(refused)).toBe('no_new_topics')
  })
})

describe('what the plan read says', () => {
  it('offers the button (canReplan) only when every slot is stopped', async () => {
    const { brandId } = await plannedAndStopped()
    const read = async () =>
      (await w.owner.request('GET', contentPath(brandId, '/plan'))).json.plans[0].canReplan as boolean
    expect(await read()).toBe(true)
    const [slot] = await w.slots(brandId)
    await w.q(`update app.content_plan_slot set state = 'awaiting_approval' where id = $1`, [slot!.id])
    expect(await read()).toBe(false)
    await w.q(`update app.content_plan_slot set state = 'stopped' where id = $1`, [slot!.id])
    expect(await read()).toBe(true)
  })
})

describe('the lock order of planning again', () => {
  // Same method as lock-order.test.ts: a second connection holds the brand row; planning again starts and must wait on
  // it (it takes the brand row first); the holder then takes a slot of the week and the audit chain, the locks the
  // waiting side would already hold if it had taken them first. With the order kept both finish; broken, Postgres
  // aborts one with a deadlock.
  it('takes the brand row before the slots and the audit chain: a holder of the brand row and then a slot does not deadlock it', async () => {
    const { brandId } = await plannedAndStopped()
    const slot = (await w.slots(brandId))[0]!
    const holding = await w.stack.db.admin.connect()
    try {
      await holding.query('begin')
      await holding.query('select 1 from app.brand where id = $1 for update', [brandId])
      const replanning = replan(brandId)
      for (let waited = 0; waited < 600; waited++) {
        const { rows } = await w.stack.db.admin.query(
          `select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        )
        if (rows[0].n > 0) break
        await sleep(25)
      }
      await holding.query('select 1 from app.content_plan_slot where id = $1 for update', [slot.id])
      await holding.query(
        `select audit.append($1::uuid, 'system'::app.actor_kind, null, 'test.holder', 'success', null, null)`,
        [brandId],
      )
      await holding.query('commit')
      expect((await replanning).status).toBe(200)
    } finally {
      await holding.query('rollback').catch(() => undefined)
      holding.release()
    }
  }, 60_000)
})
