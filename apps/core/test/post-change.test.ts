import { copywriterInputSchema } from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { planWeekFor } from '../src/content/plan.ts'
import { registerSocialPostChangeHandler } from '../src/content/post-change.ts'
import { COPYWRITER, contentWorld, DIRECTOR, reviewed, variant, WEEK, written } from './content-support.ts'
import type { ContentWorld } from './content-support.ts'

// Finding 4 of the M13 review: "Ask for changes" on a social post writes it again from the comment, as a new
// version of the same item, up to three times.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('post-change')
  registerSocialPostChangeHandler(w.stack.changeHandlers, w.jobs)
}, 120_000)
afterAll(async () => w?.stack.close())

const path = (brandId: string, rest: string) => `/api/v1/brands/${brandId}/content${rest}`

async function planned() {
  const { brandId, factId } = await w.approvedBrief()
  await planWeekFor(w.stack.appPool, w.jobs, {
    brandId,
    weekStart: WEEK,
    actor: { kind: 'user', userId: w.ownerId },
  })
  return { brandId, factId }
}

// Takes the first slot's writer and director through to a post waiting for approval; returns the version to decide.
async function toApproval(brandId: string, factId: string, caption: string) {
  const slot = (await w.slots(brandId))[0]!
  await w.reply(
    slot.job_id!,
    COPYWRITER,
    written(variant([factId], { caption }), variant([factId], { caption: `${caption} (other)` })),
  )
  await w.reply((await w.slots(brandId))[0]!.job_id!, DIRECTOR, reviewed(2, 0))
  const done = (await w.slots(brandId))[0]!
  expect(done.state).toBe('awaiting_approval')
  const row = (
    await w.q(
      `select i.id as item_id, v.id as version_id, v.hash, v.number from app.content_item i
         join app.content_version v on v.id = i.current_version_id where i.id = $1`,
      [done.content_item_id],
    )
  )[0]
  return { itemId: row.item_id as string, versionId: row.version_id as string, hash: row.hash as string }
}
const askFor = (brandId: string, post: { itemId: string; versionId: string }, comment: string) =>
  w.owner.request('POST', path(brandId, `/${post.itemId}/versions/${post.versionId}/changes`), {
    body: { comment },
  })
const slotView = async (brandId: string) =>
  (await w.owner.request('GET', path(brandId, '/plan'))).json.plans[0].slots[0] as {
    state: string
    reason: string | null
  }

describe('ask for changes on a social post', () => {
  it('starts the copywriter with the comment and the post it replaces, and the result is the next version of the same item', async () => {
    const { brandId, factId } = await planned()
    const post = await toApproval(brandId, factId, 'Open since 2019, still coating with care.')
    const reply = await askFor(brandId, post, '  Mention the free first wash.  ')
    expect(reply.status, JSON.stringify(reply.json)).toBe(201)
    expect(reply.json.runId).toEqual(expect.any(String))

    const slot = (await w.slots(brandId))[0]!
    expect(slot).toMatchObject({ state: 'in_production', attempt: 0, content_item_id: post.itemId })
    const job = (await w.jobsOf(brandId, COPYWRITER)).find((j) => j.jobId === slot.job_id)!
    const change = copywriterInputSchema.parse(job.input).change!
    expect(change.comment).toBe('Mention the free first wash.')
    expect(change.previous).toBe('Open since 2019, still coating with care.')
    // While it is written again the screen says so, not "turned down".
    expect(await slotView(brandId)).toMatchObject({ state: 'in_production' })

    await w.reply(
      slot.job_id!,
      COPYWRITER,
      written(
        variant([factId], { caption: 'Open since 2019. Your first wash is on us.' }),
        variant([factId], { caption: 'Free first wash, and care for years.' }),
      ),
    )
    await w.reply((await w.slots(brandId))[0]!.job_id!, DIRECTOR, reviewed(2, 0))

    const after = (await w.slots(brandId))[0]!
    expect(after).toMatchObject({ state: 'awaiting_approval', content_item_id: post.itemId })
    expect(
      await w.q(`select 1 from app.content_item where brand_id = $1 and kind = 'social_post'`, [brandId]),
    ).toHaveLength(1)
    const versions = await w.q(
      `select v.number, s.state from app.content_version v
         join app.content_version_state s on s.content_version_id = v.id
        where v.content_item_id = $1 order by v.number`,
      [post.itemId],
    )
    expect(versions).toEqual([
      { number: 1, state: 'rejected' },
      { number: 2, state: 'awaiting_approval' },
    ])
    expect(await slotView(brandId)).toMatchObject({ state: 'awaiting_approval' })
  })

  it('allows three owner-requested rewrites; the fourth ask starts nothing and says what to do', async () => {
    const { brandId, factId } = await planned()
    let post = await toApproval(brandId, factId, 'First caption.')
    for (const round of [1, 2, 3]) {
      const reply = await askFor(brandId, post, `Change number ${round}.`)
      expect(reply.json.runId, `round ${round}`).toEqual(expect.any(String))
      const slot = (await w.slots(brandId))[0]!
      await w.reply(
        slot.job_id!,
        COPYWRITER,
        written(
          variant([factId], { caption: `Round ${round} caption A.` }),
          variant([factId], { caption: `Round ${round} caption B.` }),
        ),
      )
      await w.reply((await w.slots(brandId))[0]!.job_id!, DIRECTOR, reviewed(2, 0))
      const row = (
        await w.q(
          `select v.id, v.hash from app.content_item i join app.content_version v on v.id = i.current_version_id
            where i.id = $1`,
          [post.itemId],
        )
      )[0]
      post = { ...post, versionId: row.id, hash: row.hash }
    }
    const jobsBefore = (await w.jobsOf(brandId, COPYWRITER)).length
    const fourth = await askFor(brandId, post, 'And once more.')
    expect(fourth.status, JSON.stringify(fourth.json)).toBe(201)
    expect(fourth.json).toEqual({ approvalId: expect.any(String), runId: null, notStarted: 'revision_limit' })
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(jobsBefore)
    expect(await slotView(brandId)).toEqual(
      expect.objectContaining({
        state: 'needs_decision',
        reason: 'You have asked for changes three times. Write this one yourself or plan the week again.',
      }),
    )
  })

  it('keeps the decision and starts nothing when the writers are not available, and says so on the slot', async () => {
    const { brandId, factId } = await planned()
    const post = await toApproval(brandId, factId, 'A caption.')
    await w.q(`update app.agent_definition_version set live = false where agent = 'copywriter'`)
    try {
      const reply = await askFor(brandId, post, 'Shorter please.')
      expect(reply.status, JSON.stringify(reply.json)).toBe(201)
      expect(reply.json).toMatchObject({ runId: null, notStarted: 'agent_unavailable' })
    } finally {
      await w.q(`update app.agent_definition_version set live = true where agent = 'copywriter'`)
    }
    const view = await slotView(brandId)
    expect(view.state).toBe('needs_decision')
    expect(view.reason).toMatch(/^[A-Z].*\.$/)
    expect(view.reason).not.toMatch(/agent_unavailable|_/)
  })
})
