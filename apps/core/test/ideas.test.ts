import { agentFilesHash, withBrand } from '@mkt/db'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { registerIdeaHandlers } from '../src/ideas/results.ts'
import { FACTS_FROM_QUESTIONNAIRE, ideaUsage } from '../src/ideas/service.ts'
import { WEEKLY_BRIEF, weeklyIdeasDue } from '../src/ideas/weekly.ts'
import { factHash } from '../src/onboarding/suggestions.ts'
import { postResult, startAttempt, type JobsDeps } from '../src/jobs/service.ts'
import { verifyAttemptToken, type AttemptClaims } from '../src/jobs/token.ts'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

const PASSWORD = 'correct horse battery'
const dir = (name: string) => fileURLToPath(new URL(`../../../agents/${name}`, import.meta.url))

let stack: Stack
let jobs: JobsDeps
let admin: TestClient
let viewer: TestClient
let otherAdmin: TestClient
let adminId: string
let brandA: string
let brandB: string
let n = 0
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const base = (b: string) => `/api/v1/brands/${b}/ideas`

const REEL = {
  kind: 'video_script',
  brief: 'A Sankranti offer on our gift box',
  place: 'instagram_reel',
  seconds: 30,
}

async function freshBrand(withFact = true): Promise<string> {
  const id = await addBrand(stack, `idea-${(n += 1)}`)
  await q(`update app.brand set status = 'active' where id = $1`, [id])
  if (withFact) {
    const statement = 'A gift box holds 24 laddoos and costs 649 rupees.'
    await q(
      `insert into app.verified_fact (brand_id, statement, fact_hash, source_ids, confirmed_by, review_date)
       values ($1, $2, $3, '{}', $4, current_date + 90)`,
      [id, statement, factHash(statement), adminId],
    )
  }
  return id
}

async function claimFor(ideaId: string): Promise<AttemptClaims> {
  const run = (await q('select run_id from app.idea where id = $1', [ideaId]))[0].run_id as string
  const job = (await q(`select job_id from app.job_input where run_id = $1`, [run]))[0].job_id as string
  await q(`update pgboss.job set state = 'active', started_on = now() where id = $1`, [job])
  const started = await startAttempt(jobs, job, 'w1')
  if (started.finished || 'outcome' in started) throw new Error('unexpected')
  const check = verifyAttemptToken(
    jobs.attemptTokenSecret,
    started.token,
    Math.floor(jobs.now().getTime() / 1000),
  )
  if (!check.ok) throw new Error('token')
  return check.claims
}

const scene = (from: number, to: number) => ({
  from,
  to,
  see: 'Hands break a laddoo in half.',
  say: { mode: 'text', text: 'Made the way Aaji made it.' },
})
const RESULT = {
  kind: 'video_script',
  found: ['Three of four Pune sweet shops post Sankranti offers.'],
  angle: 'Homemade taste.',
  title: 'Gift box reel',
  scenes: [scene(0, 10), scene(10, 20), scene(20, 30)],
  caption: 'Sankranti tastes better with our own jaggery.',
  hashtags: ['#MakarSankranti'],
  sources: [{ url: 'https://a.example/x', title: 'A page' }],
  searches: 3,
}

// Ends every ask still at work, so the next test may start one.
const clearWorking = () =>
  q(`update app.idea set state = 'failed', failure = 'test', finished_at = now() where state = 'working'`)

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true })
  if (!stack.jobs) throw new Error('withQueue')
  jobs = stack.jobs
  registerIdeaHandlers(jobs.results, jobs.settled)
  adminId = await addUser(stack, { email: 'owner@idea.test', password: PASSWORD, platformOwner: true })
  brandA = await freshBrand()
  brandB = await freshBrand()
  await addUser(stack, { email: 'admin@idea.test', password: PASSWORD, role: 'brand_admin', brandId: brandA })
  await addUser(stack, { email: 'viewer@idea.test', password: PASSWORD, role: 'viewer', brandId: brandA })
  await addUser(stack, { email: 'other@idea.test', password: PASSWORD, role: 'brand_admin', brandId: brandB })
  admin = (await enrolledClient(stack, 'admin@idea.test', PASSWORD)).client
  viewer = (await enrolledClient(stack, 'viewer@idea.test', PASSWORD)).client
  otherAdmin = (await enrolledClient(stack, 'other@idea.test', PASSWORD)).client
  await q(
    `insert into app.agent_definition_version (agent, version, model, effort, files_hash, live)
     values ('trend', 1, 'claude-sonnet-5-5', 'medium', $1, true)`,
    [agentFilesHash(dir('trend'))],
  )
}, 120_000)
afterAll(async () => stack?.close())

describe('asking', () => {
  it('a business admin asks: a working row, one job for the trend agent with the facts and the request', async () => {
    const res = await admin.request('POST', base(brandA), { body: REEL })
    expect(res.status).toBe(201)
    const row = (
      await q('select state, kind, place, seconds, source, run_id from app.idea where id = $1', [
        res.json.ideaId,
      ])
    )[0]
    expect(row).toMatchObject({
      state: 'working',
      kind: 'video_script',
      place: 'instagram_reel',
      seconds: 30,
      source: 'customer',
    })
    const jobsOfRun = await q('select agent, class, input from app.job_input where run_id = $1', [row.run_id])
    expect(jobsOfRun).toHaveLength(1)
    expect(jobsOfRun[0].agent).toBe('trend')
    expect(jobsOfRun[0].input.ideaId).toBe(res.json.ideaId)
    expect(jobsOfRun[0].input.input.request).toBe(REEL.brief)
    expect(jobsOfRun[0].input.input.facts).toHaveLength(1)
    expect(jobsOfRun[0].input.input.place).toBe('instagram_reel')
  })

  it('a viewer cannot ask, another business cannot reach it, and the body is checked', async () => {
    await clearWorking()
    expect((await viewer.request('POST', base(brandA), { body: REEL })).status).toBe(403)
    expect((await otherAdmin.request('POST', base(brandA), { body: REEL })).status).toBe(404)
    const bad = await admin.request('POST', base(brandA), { body: { kind: 'video_script', brief: 'A reel' } })
    expect(bad.status).toBe(400)
  })

  it('refuses once the paid month has ended, and takes it on the last day of it', async () => {
    await clearWorking()
    const paid = await freshBrand()
    await addUser(stack, { email: 'paid@idea.test', password: PASSWORD, role: 'brand_admin', brandId: paid })
    const c = (await enrolledClient(stack, 'paid@idea.test', PASSWORD)).client
    const endsIn = (days: number) =>
      q(
        `insert into app.brand_service (brand_id, service_key, state, period_end)
         values ($1, 'meta', 'working', (now() at time zone 'Asia/Kolkata')::date + $2::int)
         on conflict (brand_id, service_key) do update set period_end = excluded.period_end`,
        [paid, days],
      )
    await endsIn(-1)
    const refused = await c.request('POST', base(paid), { body: REEL })
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('month_ended')
    expect(await q('select 1 from app.idea where brand_id = $1', [paid])).toHaveLength(0)
    await endsIn(0)
    expect((await c.request('POST', base(paid), { body: REEL })).status).toBe(201)
  })

  it('refuses plainly when the business has no confirmed fact', async () => {
    const empty = await freshBrand(false)
    await addUser(stack, {
      email: `nofact${n}@idea.test`,
      password: PASSWORD,
      role: 'brand_admin',
      brandId: empty,
    })
    const c = (await enrolledClient(stack, `nofact${n}@idea.test`, PASSWORD)).client
    const res = await c.request('POST', base(empty), { body: REEL })
    expect(res.status).toBe(409)
    expect(res.json.error.code).toBe('facts_needed')
  })

  // A self-serve business that finished its questionnaire before finishing made its answers facts: the questionnaire
  // as the finish left it (each answer an owner statement), with no fact.
  async function finishedBefore(answers: Record<string, string>): Promise<{ id: string; c: TestClient }> {
    const id = await freshBrand(false)
    await q('update app.brand set self_serve = true where id = $1', [id])
    const email = `finished${n}@idea.test`
    const userId = await addUser(stack, { email, password: PASSWORD, role: 'brand_admin', brandId: id })
    const made = await q(
      `insert into app.questionnaire (brand_id, run_id, finished_at, finished_by)
       values ($1, null, now(), $2) returning id`,
      [id, userId],
    )
    let position = 0
    for (const [key, value] of Object.entries(answers)) {
      position += 1
      const question = await q(
        `insert into app.question (brand_id, questionnaire_id, key, position, text, why)
         values ($1, $2, $3, $4, 't', 'w') returning id`,
        [id, made[0].id, key, position],
      )
      const source = await q(
        `insert into app.research_source (brand_id, kind, result, extract, stated_by)
         values ($1, 'owner_statement', 'stated', $2, $3) returning id`,
        [id, value, userId],
      )
      await q(
        `insert into app.answer (brand_id, question_id, value, answered_by, source_id) values ($1, $2, $3, $4, $5)`,
        [id, question[0].id, value, userId, source[0].id],
      )
    }
    return { id, c: (await enrolledClient(stack, email, PASSWORD)).client }
  }
  const factCount = async (brandId: string) =>
    (
      await q(`select count(*)::int as n from app.verified_fact where brand_id = $1 and status = 'active'`, [
        brandId,
      ])
    )[0].n as number

  it('makes the facts of a self-serve business that finished its questionnaire earlier, once, and asks', async () => {
    await clearWorking()
    const { id, c } = await finishedBefore({
      what_they_sell: 'Laddoos and gift boxes, made at home.',
      places_served: 'Pune',
      tone_of_voice: 'Warm and simple',
      never_say: 'Never say cheapest.',
    })
    const res = await c.request('POST', base(id), { body: REEL })
    expect(res.status).toBe(201)
    const facts = await q(
      `select statement from app.verified_fact where brand_id = $1 and status = 'active' order by statement`,
      [id],
    )
    expect(facts.map((f) => f.statement)).toEqual([
      'Places served: Pune.',
      'What the business sells: Laddoos and gift boxes, made at home.',
    ])
    await clearWorking()
    expect((await c.request('POST', base(id), { body: REEL })).status).toBe(201)
    expect(await factCount(id)).toBe(2)
    await clearWorking()
  })

  it('still refuses a self-serve business with no answer that is a fact, and says where to add one', async () => {
    const { id, c } = await finishedBefore({ tone_of_voice: 'Playful', never_say: 'Never say cheapest.' })
    const res = await c.request('POST', base(id), { body: REEL })
    expect(res.status).toBe(409)
    expect(res.json.error).toEqual({
      code: 'facts_needed',
      message: FACTS_FROM_QUESTIONNAIRE,
      details: { questionnaire: true },
    })
    expect(await factCount(id)).toBe(0)
  })

  it('refuses plainly while the trend agent has no live release', async () => {
    await clearWorking()
    await q(`update app.agent_definition_version set live = false where agent = 'trend'`)
    const res = await admin.request('POST', base(brandA), { body: REEL })
    await q(`update app.agent_definition_version set live = true where agent = 'trend'`)
    expect(res.status).toBe(503)
    expect(res.json.error.code).toBe('agent_unavailable')
    expect(res.json.error.message).toContain('not switched on')
    expect((await admin.request('GET', base(brandA))).json.available).toBe(true)
  })

  it('allows two asks at once and refuses the third', async () => {
    await clearWorking()
    expect((await admin.request('POST', base(brandA), { body: REEL })).status).toBe(201)
    expect((await admin.request('POST', base(brandA), { body: REEL })).status).toBe(201)
    const third = await admin.request('POST', base(brandA), { body: REEL })
    expect(third.status).toBe(409)
    expect(third.json.error.code).toBe('idea_busy')
  })

  it('stops at 40 a month, counts only asks that did not fail, and says when it starts again', async () => {
    await clearWorking()
    const b = await freshBrand()
    await addUser(stack, { email: `lim${n}@idea.test`, password: PASSWORD, role: 'brand_admin', brandId: b })
    const c = (await enrolledClient(stack, `lim${n}@idea.test`, PASSWORD)).client
    await q(
      `insert into app.idea (brand_id, kind, request, state, result, finished_at)
       select $1, 'ideas', 'ten ideas', 'ready', $2::jsonb, now() from generate_series(1, 39)`,
      [b, JSON.stringify({ kind: 'ideas' })],
    )
    await q(
      `insert into app.idea (brand_id, kind, request, state, failure, finished_at)
       select $1, 'ideas', 'failed one', 'failed', 'x', now() from generate_series(1, 5)`,
      [b],
    )
    expect((await c.request('GET', base(b))).json.usage).toMatchObject({ used: 39, limit: 40 })
    expect((await c.request('POST', base(b), { body: REEL })).status).toBe(201)
    // The fortieth is written: it counts. The next is refused.
    await q(
      `update app.idea set state = 'ready', result = '{"kind":"ideas"}'::jsonb, finished_at = now()
        where brand_id = $1 and state = 'working'`,
      [b],
    )
    const over = await c.request('POST', base(b), { body: REEL })
    expect(over.status).toBe(409)
    expect(over.json.error.code).toBe('idea_limit')
    expect(over.json.error.message).toContain('1st')
  })
})

describe('the answer', () => {
  it('the result makes the ask ready and is read back with its sources', async () => {
    await clearWorking()
    const ideaId = (await admin.request('POST', base(brandA), { body: REEL })).json.ideaId as string
    const claims = await claimFor(ideaId)
    const posted = await postResult(jobs, claims, { type: 'trend.v1', result: RESULT })
    expect(posted.status).toBe('applied')
    const one = (await viewer.request('GET', `${base(brandA)}/${ideaId}`)).json
    expect(one).toMatchObject({
      state: 'ready',
      kind: 'video_script',
      result: { searches: 3, title: 'Gift box reel' },
    })
    expect(one.result.sources[0].url).toBe('https://a.example/x')
    const list = (await viewer.request('GET', base(brandA))).json
    expect(list.items[0]).toMatchObject({ id: ideaId, state: 'ready' })
    expect(list.items[0].result).toBeUndefined()
  })

  it('a result that does not fit the shape is refused and the ask stays at work', async () => {
    await clearWorking()
    const ideaId = (await admin.request('POST', base(brandA), { body: REEL })).json.ideaId as string
    const claims = await claimFor(ideaId)
    await expect(
      postResult(jobs, claims, { type: 'trend.v1', result: { ...RESULT, scenes: [] } }),
    ).rejects.toMatchObject({
      status: 422,
    })
    expect((await q('select state from app.idea where id = $1', [ideaId]))[0].state).toBe('working')
  })

  it('another business cannot read it', async () => {
    const ideaId = (await q(`select id from app.idea where brand_id = $1 limit 1`, [brandA]))[0].id as string
    expect((await otherAdmin.request('GET', `${base(brandA)}/${ideaId}`)).status).toBe(404)
    expect((await otherAdmin.request('GET', `${base(brandB)}/${ideaId}`)).status).toBe(404)
  })
})

describe('saving', () => {
  it('an admin saves and unsaves; a viewer cannot', async () => {
    const ideaId = (await q(`select id from app.idea where brand_id = $1 limit 1`, [brandA]))[0].id as string
    const url = `${base(brandA)}/${ideaId}/saved`
    expect((await admin.request('PUT', url, { body: { saved: true } })).json).toEqual({ saved: true })
    expect((await q('select saved from app.idea where id = $1', [ideaId]))[0].saved).toBe(true)
    expect((await viewer.request('PUT', url, { body: { saved: false } })).status).toBe(403)
    expect((await admin.request('PUT', url, { body: { saved: false } })).json).toEqual({ saved: false })
  })
})

describe('the weekly ideas', () => {
  const at = (iso: string): JobsDeps => ({ ...jobs, now: () => new Date(iso) })
  // Rows are stamped by the database's real clock, so the days asked about are counted from the real today: the next
  // Friday (11:30 in India), and the Tuesday before it.
  const day = (plusDays: number) => {
    const d = new Date()
    d.setUTCHours(6, 0, 0, 0)
    d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7) + plusDays)
    return d.toISOString()
  }
  const FRIDAY = day(0)
  const TUESDAY = day(-3)
  let weeklyBrand: string

  it('asks nothing on a Tuesday', async () => {
    weeklyBrand = await freshBrand()
    await q('update app.brand set auto_plan = true where id = $1', [weeklyBrand])
    const done = await weeklyIdeasDue(stack.appPool, at(TUESDAY))
    expect(done).toEqual({ asked: 0, alreadyAsked: 0, skipped: [] })
    expect((await q(`select 1 from app.idea where brand_id = $1`, [weeklyBrand])).length).toBe(0)
  })

  it('on a Friday asks once for a business that plans by itself: a weekly row the customer is not charged for', async () => {
    const done = await weeklyIdeasDue(stack.appPool, at(FRIDAY))
    expect(done.asked).toBe(1)
    expect(done.skipped).toEqual([])
    const rows = await q(`select source, kind, request, state, run_id from app.idea where brand_id = $1`, [
      weeklyBrand,
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      source: 'weekly',
      kind: 'ideas',
      request: WEEKLY_BRIEF,
      state: 'working',
    })
    const run = await q('select started_by_kind from app.run where id = $1', [rows[0].run_id])
    expect(run[0].started_by_kind).toBe('system')
    const audit = await q(`select actor_kind from audit.log where action = 'idea.asked' and subject = $1`, [
      (await q('select id from app.idea where brand_id = $1', [weeklyBrand]))[0].id,
    ])
    expect(audit[0].actor_kind).toBe('system')
    const used = await withBrand(stack.appPool, weeklyBrand, (client) =>
      ideaUsage(client, weeklyBrand, new Date(FRIDAY)),
    )
    expect(used.used).toBe(0)
  })

  it('does not ask again the same week, and asks again the week after', async () => {
    // The row was stamped by the database's real clock; put it on this test's own Friday so the days asked about
    // (counted from that Friday) do not depend on which weekday the suite runs on.
    await q(`update app.idea set created_at = $2 where brand_id = $1 and source = 'weekly'`, [
      weeklyBrand,
      FRIDAY,
    ])
    expect(await weeklyIdeasDue(stack.appPool, at(day(1)))).toMatchObject({
      asked: 0,
      alreadyAsked: 1,
    })
    await q(
      `update app.idea set state = 'failed', failure = 'test', finished_at = now() where brand_id = $1`,
      [weeklyBrand],
    )
    expect(await weeklyIdeasDue(stack.appPool, at(day(7)))).toMatchObject({ asked: 1 })
  })

  it('leaves out a business with no confirmed fact, and one that did not switch planning on, with a reason', async () => {
    const noFacts = await freshBrand(false)
    await q('update app.brand set auto_plan = true where id = $1', [noFacts])
    const off = await freshBrand()
    const done = await weeklyIdeasDue(stack.appPool, at(day(14)))
    expect(done.skipped).toContainEqual({ brandId: noFacts, code: 'facts_needed' })
    expect(done.skipped.map((s) => s.brandId)).not.toContain(off)
    expect((await q(`select 1 from app.idea where brand_id = $1`, [off])).length).toBe(0)
  })
})
