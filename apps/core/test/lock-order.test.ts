import { withBrand } from '@mkt/db'
import { seedDefinition } from '@mkt/db/testing'
import { sleep } from '@mkt/test-support'
import type { PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { registerSummaryHandlers } from '../src/agents/register.ts'
import { tick } from '../src/approvals/requests.ts'
import { approve, askForChanges } from '../src/approvals/service.ts'
import type { ChangeHandlers } from '../src/content/change-handlers.ts'
import { registerSocialPostChangeHandler } from '../src/content/post-change.ts'
import { editPost, undoApproval } from '../src/content/post-edit.ts'
import { moveSlot, stopSlot } from '../src/content/slots.ts'
import { ManualClock } from '../src/notify/doubles.ts'
import { createVersion, moveState } from '../src/content/versions.ts'
import { createJob, createRun, postResult, type JobsDeps } from '../src/jobs/service.ts'
import { releaseHeldJobs } from '../src/killswitch/release.ts'
import { releaseSwitch, setSwitch } from '../src/killswitch/service.ts'
import { replaceFact, retireFact } from '../src/onboarding/facts-rules.ts'
import { factHash } from '../src/onboarding/suggestions.ts'
import { BRIEF, GOOD_RESULT, claim, startRun } from './summary-support.ts'
import { addBrand, addUser, createStack, type Stack } from './support.ts'

// One lock order everywhere: brand row, job_input, run, then the slot's job control row, the slot, the content rows
// (item, version state), approval_request, audit chain. Stopping a slot and asking for changes on its post both take
// the slot before the version's state row (R57, corrected in R83). Each test
// below is one way two transactions could wait on each other if a path broke that order. A second connection
// holds one lock; the other transaction is started and the test waits (pg_stat_activity) until it is really
// blocked; then the holder takes the lock the blocked side would already hold in the wrong order. With the
// order kept, the holder gets it and both finish; with it broken, Postgres aborts one with a deadlock.

let stack: Stack
let jobs: JobsDeps
let brand: string
let adminId: string
let definitionId: string

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true })
  if (!stack.jobs) throw new Error('withQueue')
  jobs = stack.jobs
  registerSummaryHandlers(jobs.results, jobs)
  jobs.results.set('test.close', async (client, ctx) => {
    const { versionId } = ctx.result as { versionId: string }
    await moveState(client, jobs, versionId, 'superseded', { kind: 'system' })
    return { closed: versionId }
  })
  brand = await addBrand(stack, 'lock-order')
  adminId = await addUser(stack, {
    email: 'lo@example.test',
    password: 'x'.repeat(14),
    role: 'brand_admin',
    brandId: brand,
  })
  definitionId = await seedDefinition(stack.db)
}, 120_000)
afterAll(async () => {
  await stack?.close()
})

async function untilSomeoneWaitsOnALock(): Promise<void> {
  const end = Date.now() + 15_000
  while (Date.now() < end) {
    const { rows } = await stack.db.admin.query(
      `select count(*)::int as n from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    )
    if (rows[0].n > 0) return
    await sleep(25)
  }
  throw new Error('nothing started waiting on a lock')
}

async function holder(): Promise<PoolClient> {
  const client = await stack.db.admin.connect()
  await client.query('begin')
  return client
}
// Takes the lock a chain write needs, as any transaction writing an audit entry does.
const auditEntry = (client: PoolClient) =>
  client.query(
    `select audit.append($1::uuid, 'system'::app.actor_kind, null, 'test.holder', 'success', null, null)`,
    [brand],
  )

async function awaitingApproval(): Promise<string> {
  const item = (
    await stack.db.admin.query(
      `insert into app.content_item (brand_id, kind) values ($1, 'article') returning id`,
      [brand],
    )
  ).rows[0].id as string
  return withBrand(stack.appPool, brand, async (client) => {
    const created = await createVersion(client, jobs, {
      brandId: brand,
      contentItemId: item,
      payload: { kind: 'article', language: 'en', title: 'T', body: [{ type: 'paragraph', text: 'Hello' }] },
      createdBy: { kind: 'system' },
    })
    await moveState(client, jobs, created.versionId, 'in_checks', { kind: 'system' })
    await moveState(client, jobs, created.versionId, 'awaiting_approval', { kind: 'system' })
    return created.versionId
  })
}

describe('one lock order across release, the approvals tick and results', () => {
  it('the tick takes the brand row before its audit write: a holder of the brand row and then the chain does not deadlock it', async () => {
    await awaitingApproval()
    const clock = new ManualClock(new Date())
    // Each tick is two days on; reminders go out one per tick; the next tick is the overdue one (an audit write, then notifications).
    for (let i = 0; i < 10; i += 1) {
      const { rows } = await stack.db.admin.query(
        `select r.reminders_sent >= s.reminder_count as done from app.approval_request r
           join app.approval_setting s on s.brand_id = r.brand_id where r.brand_id = $1 and not r.overdue`,
        [brand],
      )
      if (rows.length > 0 && rows.every((r) => r.done)) break
      clock.advance(48 * 3_600_000)
      await tick(stack.appPool, { clock, audit: jobs.audit })
    }
    // A release holds the brand row, and writes its entry later.
    const holding = await holder()
    try {
      await holding.query('select 1 from app.brand where id = $1 for update', [brand])
      clock.advance(48 * 3_600_000)
      const ticking = tick(stack.appPool, { clock, audit: jobs.audit })
      await untilSomeoneWaitsOnALock()
      await auditEntry(holding)
      await holding.query('commit')
      const result = await ticking
      expect(result).toMatchObject({ failedBrands: 0 })
      expect(result.overdue).toBeGreaterThanOrEqual(1)
    } finally {
      await holding.query('rollback').catch(() => undefined)
      holding.release()
    }
  }, 60_000)

  it('a release applies a held result that closes an approval request: its own audit entry waits until after, so a holder of the request then the chain does not deadlock it', async () => {
    const versionId = await awaitingApproval()
    const jobId = await withBrand(stack.appPool, brand, async (client) => {
      const runId = await createRun(client, brand, {
        agent: 'closer',
        definitionVersionId: definitionId,
        startedByKind: 'system',
        startedById: null,
      })
      return createJob(client, jobs, brand, {
        runId,
        jobClass: 'interactive',
        input: {},
        expectedResultType: 'test.close',
      })
    })
    const claims = await claim(stack, jobs, jobId)
    await setSwitch(
      stack.appPool,
      { audit: jobs.audit },
      { brandId: brand, scope: 'brand', target: null, actor: adminId },
    )
    expect(await postResult(jobs, claims, { type: 'test.close', result: { versionId } })).toEqual({
      status: 'held',
    })
    const holding = await holder()
    try {
      await holding.query('select 1 from app.approval_request where content_version_id = $1 for update', [
        versionId,
      ])
      const releasing = releaseSwitch(
        stack.appPool,
        { audit: jobs.audit, afterRelease: releaseHeldJobs(jobs) },
        { brandId: brand, scope: 'brand', target: null, actor: adminId },
      ).then(
        (value) => value,
        (error: unknown) => error,
      )
      await untilSomeoneWaitsOnALock()
      await auditEntry(holding)
      await holding.query('commit')
      const released = await releasing
      expect(released).toMatchObject({ released: true })
    } finally {
      await holding.query('rollback').catch(() => undefined)
      holding.release()
    }
    const done = await stack.db.admin.query('select finished_at from app.job_input where job_id = $1', [
      jobId,
    ])
    expect(done.rows[0].finished_at).not.toBeNull()
    const state = await stack.db.admin.query(
      'select state from app.content_version_state where content_version_id = $1',
      [versionId],
    )
    expect(state.rows[0].state).toBe('superseded')
  }, 60_000)

  it('a decision on a brief takes the brand row before the onboarding row: a release that holds the brand row and then applies a held strategist result does not deadlock it', async () => {
    await stack.db.admin.query(
      `insert into app.onboarding (brand_id, step) values ($1, 'brief') on conflict (brand_id) do nothing`,
      [brand],
    )
    const item = (
      await stack.db.admin.query(
        `insert into app.content_item (brand_id, kind) values ($1, 'strategy_brief') returning id`,
        [brand],
      )
    ).rows[0].id as string
    const version = await withBrand(stack.appPool, brand, async (client) => {
      const created = await createVersion(client, jobs, {
        brandId: brand,
        contentItemId: item,
        payload: { kind: 'strategy_brief', language: 'en', body: [{ type: 'paragraph', text: 'Shine.' }] },
        createdBy: { kind: 'system' },
      })
      await moveState(client, jobs, created.versionId, 'in_checks', { kind: 'system' })
      await moveState(client, jobs, created.versionId, 'awaiting_approval', { kind: 'system' })
      return created
    })
    const holding = await holder()
    try {
      // A release holds the brand row; applying the held brief result then takes the onboarding row.
      await holding.query('select 1 from app.brand where id = $1 for update', [brand])
      const deciding = approve(stack.appPool, jobs, {
        brandId: brand,
        itemId: item,
        versionId: version.versionId,
        actor: { kind: 'user', userId: adminId },
        role: 'platform_owner',
        hash: version.hash,
        scheme: 'cv1',
      }).then(
        (value) => value,
        (error: unknown) => error,
      )
      await untilSomeoneWaitsOnALock()
      await holding.query('select 1 from app.onboarding where brand_id = $1 for update', [brand])
      await holding.query('commit')
      expect(await deciding).toMatchObject({ approvalId: expect.any(String) })
    } finally {
      await holding.query('rollback').catch(() => undefined)
      holding.release()
    }
  }, 60_000)

  // A brand at the brief with one fact in force, and a brief waiting for approval that cites it.
  async function briefCitingAFact(
    slug: string,
  ): Promise<{ brandId: string; factId: string; versionId: string }> {
    const brandId = await addBrand(stack, slug)
    await stack.db.admin.query(`insert into app.onboarding (brand_id, step) values ($1, 'brief')`, [brandId])
    const statement = 'Open since 2019.'
    const fact = (
      await stack.db.admin.query(
        `insert into app.verified_fact (brand_id, statement, fact_hash, source_ids, confirmed_by, review_date)
         values ($1, $2, $3, '{}', $4, current_date + 90) returning id`,
        [brandId, statement, factHash(statement), adminId],
      )
    ).rows[0].id as string
    const item = (
      await stack.db.admin.query(
        `insert into app.content_item (brand_id, kind) values ($1, 'strategy_brief') returning id`,
        [brandId],
      )
    ).rows[0].id as string
    const versionId = await withBrand(stack.appPool, brandId, async (client) => {
      const created = await createVersion(client, jobs, {
        brandId,
        contentItemId: item,
        payload: {
          kind: 'strategy_brief',
          language: 'en',
          body: [{ type: 'paragraph', text: 'Shine.' }],
          fact_refs: [{ fact_id: fact, text_hash: `sha256:${factHash(statement)}` }],
        },
        createdBy: { kind: 'system' },
      })
      await moveState(client, jobs, created.versionId, 'in_checks', { kind: 'system' })
      await moveState(client, jobs, created.versionId, 'awaiting_approval', { kind: 'system' })
      return created.versionId
    })
    return { brandId, factId: fact, versionId }
  }

  // A release holds the brand row; applying a held result then takes the onboarding row, which a fact change holds
  // unless it waited for the brand row first.
  async function againstARelease(brandId: string, change: () => Promise<unknown>): Promise<unknown> {
    const holding = await holder()
    try {
      await holding.query('select 1 from app.brand where id = $1 for update', [brandId])
      const changing = change().then(
        (value) => value,
        (error: unknown) => error,
      )
      await untilSomeoneWaitsOnALock()
      await holding.query('select 1 from app.onboarding where brand_id = $1 for update', [brandId])
      await holding.query('commit')
      return await changing
    } finally {
      await holding.query('rollback').catch(() => undefined)
      holding.release()
    }
  }
  const stateOf = async (versionId: string) =>
    (
      await stack.db.admin.query(
        'select state from app.content_version_state where content_version_id = $1',
        [versionId],
      )
    ).rows[0].state as string

  it('a fact change takes the brand row before the onboarding row: replacing a fact does not deadlock a release that applies a held result', async () => {
    const made = await briefCitingAFact('lock-order-replace')
    const replaced = await againstARelease(made.brandId, () =>
      replaceFact(stack.appPool, jobs, {
        brandId: made.brandId,
        factId: made.factId,
        statement: 'Open since 2018.',
        reviewDate: '2027-06-30',
        actor: { userId: adminId },
      }),
    )
    expect(replaced).toMatchObject({ factId: expect.any(String) })
    expect(await stateOf(made.versionId)).toBe('invalidated')
  }, 60_000)

  it('a fact change takes the brand row before the onboarding row: retiring a fact does not deadlock a release that applies a held result', async () => {
    const made = await briefCitingAFact('lock-order-retire')
    const retired = await againstARelease(made.brandId, () =>
      retireFact(stack.appPool, jobs, {
        brandId: made.brandId,
        factId: made.factId,
        actor: { userId: adminId },
      }),
    )
    expect(retired).toEqual({ factId: made.factId })
    expect(await stateOf(made.versionId)).toBe('invalidated')
  }, 60_000)

  it('a result post takes the brand row before the job row: a holder of the brand row that then wants the job row does not deadlock it', async () => {
    const { jobId } = await startRun(jobs, brand, adminId, BRIEF)
    const claims = await claim(stack, jobs, jobId)
    const holding = await holder()
    try {
      await holding.query('select 1 from app.brand where id = $1 for update', [brand])
      const posting = postResult(jobs, claims, { type: 'summary.v1', result: GOOD_RESULT }).then(
        (value) => value,
        (error: unknown) => error,
      )
      await untilSomeoneWaitsOnALock()
      await holding.query('select 1 from app.job_input where job_id = $1 for update', [jobId])
      await holding.query('commit')
      expect(await posting).toMatchObject({ status: 'applied' })
    } finally {
      await holding.query('rollback').catch(() => undefined)
      holding.release()
    }
  }, 60_000)

  // A social post (no facts cited) waiting for approval, as the writers leave one.
  async function waitingPost(
    slug: string,
  ): Promise<{ brandId: string; itemId: string; versionId: string; hash: string }> {
    const brandId = await addBrand(stack, slug)
    const itemId = (
      await stack.db.admin.query(
        `insert into app.content_item (brand_id, kind) values ($1, 'social_post') returning id`,
        [brandId],
      )
    ).rows[0].id as string
    const created = await withBrand(stack.appPool, brandId, async (client) => {
      const made = await createVersion(client, jobs, {
        brandId,
        contentItemId: itemId,
        payload: {
          kind: 'social_post',
          language: 'en',
          title: 'instagram post: Open since 2019',
          body: [{ type: 'paragraph', text: 'Open since 2019.' }],
          caption: 'Open since 2019.',
          call_to_action: 'Book a fitting',
        },
        createdBy: { kind: 'system' },
      })
      await moveState(client, jobs, made.versionId, 'in_checks', { kind: 'system' })
      await moveState(client, jobs, made.versionId, 'awaiting_approval', { kind: 'system' })
      return made
    })
    return { brandId, itemId, versionId: created.versionId, hash: created.hash }
  }

  // A release holds the brand row and then takes the content rows (the item, the version's state, its request) and
  // the audit chain, as it does when it applies a held result that makes a post. A post edit or an undo takes the
  // brand row first, so it waits for the release and never holds a later lock while it does.
  async function againstContentRelease(
    post: { brandId: string; itemId: string; versionId: string },
    change: () => Promise<unknown>,
  ): Promise<unknown> {
    const holding = await holder()
    try {
      await holding.query('select 1 from app.brand where id = $1 for update', [post.brandId])
      const changing = change().then(
        (value) => value,
        (error: unknown) => error,
      )
      await untilSomeoneWaitsOnALock()
      await holding.query('select 1 from app.content_item where id = $1 for update', [post.itemId])
      await holding.query(
        'select 1 from app.content_version_state where content_version_id = $1 for update',
        [post.versionId],
      )
      await holding.query('select 1 from app.approval_request where content_version_id = $1 for update', [
        post.versionId,
      ])
      await holding.query(
        `select audit.append($1::uuid, 'system'::app.actor_kind, null, 'test.holder', 'success', null, null)`,
        [post.brandId],
      )
      await holding.query('commit')
      return await changing
    } finally {
      await holding.query('rollback').catch(() => undefined)
      holding.release()
    }
  }

  it('a post edit takes the brand row before the content rows: it does not deadlock a release that holds the brand row and then the post', async () => {
    const post = await waitingPost('lock-order-edit')
    const edited = await againstContentRelease(post, () =>
      editPost(stack.appPool, jobs, {
        brandId: post.brandId,
        itemId: post.itemId,
        actor: { kind: 'user', userId: adminId },
        role: 'platform_owner',
        edit: {
          versionId: post.versionId,
          hash: post.hash,
          caption: 'Open since 2019, and proud.',
          hashtags: [],
          callToAction: 'Book a fitting',
        },
      }),
    )
    expect(edited).toMatchObject({ number: 2, state: 'awaiting_approval' })
    expect(await stateOf(post.versionId)).toBe('superseded')
  }, 60_000)

  it('an undo takes the brand row before the content rows: it does not deadlock a release that holds the brand row and then the post', async () => {
    const post = await waitingPost('lock-order-undo')
    await approve(stack.appPool, jobs, {
      brandId: post.brandId,
      itemId: post.itemId,
      versionId: post.versionId,
      actor: { kind: 'user', userId: adminId },
      role: 'platform_owner',
      hash: post.hash,
      scheme: 'cv1',
    })
    const undone = await againstContentRelease(post, () =>
      undoApproval(stack.appPool, jobs, {
        brandId: post.brandId,
        itemId: post.itemId,
        versionId: post.versionId,
        actor: { kind: 'user', userId: adminId },
        role: 'platform_owner',
      }),
    )
    expect(undone).toMatchObject({ number: 2, state: 'awaiting_approval' })
    expect(await stateOf(post.versionId)).toBe('superseded')
  }, 60_000)

  // A plan with one slot standing on the waiting post.
  async function slotOf(post: { brandId: string; itemId: string }): Promise<string> {
    const plan = (
      await stack.db.admin.query(
        `insert into app.content_plan (brand_id, week_start, created_by_kind) values ($1, '2026-12-07', 'system') returning id`,
        [post.brandId],
      )
    ).rows[0].id as string
    return (
      await stack.db.admin.query(
        `insert into app.content_plan_slot (brand_id, plan_id, channel, day, theme, topic, state, content_item_id)
         values ($1, $2, 'instagram', '2026-12-08', 'Care', 'Care one', 'awaiting_approval', $3) returning id`,
        [post.brandId, plan, post.itemId],
      )
    ).rows[0].id as string
  }

  it('stopping a slot takes the brand row before the slot and the content rows: it does not deadlock a release that holds the brand row and then the post', async () => {
    const post = await waitingPost('lock-order-stop')
    const slotId = await slotOf(post)
    const stopped = await againstContentRelease(post, () =>
      stopSlot(stack.appPool, jobs, { brandId: post.brandId, slotId, actor: { userId: adminId } }),
    )
    expect(stopped).toEqual({ slotId, state: 'stopped' })
    expect(await stateOf(post.versionId)).toBe('superseded')
  }, 60_000)

  it('moving a slot takes the brand row first too', async () => {
    const post = await waitingPost('lock-order-move')
    const slotId = await slotOf(post)
    const moved = await againstContentRelease(post, () =>
      moveSlot(
        stack.appPool,
        { audit: jobs.audit, now: () => new Date('2026-12-04T05:00:00Z') },
        { brandId: post.brandId, slotId, day: '2026-12-10', actor: { userId: adminId } },
      ),
    )
    expect(moved).toEqual({ slotId, day: '2026-12-10' })
  }, 60_000)

  it('asking for changes takes the slot before the post: stopping the same waiting post does not deadlock it', async () => {
    const post = await waitingPost('lock-order-ask')
    const slotId = await slotOf(post)
    const handlers: ChangeHandlers = new Map()
    registerSocialPostChangeHandler(handlers, jobs)
    // A stop holds the slot and then wants the post's version state row. The request for changes must not hold that
    // row while it waits for the slot.
    const holding = await holder()
    try {
      await holding.query('select 1 from app.content_plan_slot where id = $1 for update', [slotId])
      const asking = askForChanges(
        stack.appPool,
        { ...jobs, changeHandlers: handlers },
        {
          brandId: post.brandId,
          itemId: post.itemId,
          versionId: post.versionId,
          actor: { kind: 'user', userId: adminId },
          role: 'platform_owner',
          comment: 'Shorter, please.',
        },
      ).then(
        (value) => value,
        (error: unknown) => error,
      )
      await untilSomeoneWaitsOnALock()
      await holding.query('select 1 from app.content_item where id = $1 for update', [post.itemId])
      await holding.query(
        'select 1 from app.content_version_state where content_version_id = $1 for update',
        [post.versionId],
      )
      await holding.query('commit')
      expect(await asking).toMatchObject({ approvalId: expect.any(String) })
    } finally {
      await holding.query('rollback').catch(() => undefined)
      holding.release()
    }
    expect(await stateOf(post.versionId)).toBe('rejected')
  }, 60_000)
})
