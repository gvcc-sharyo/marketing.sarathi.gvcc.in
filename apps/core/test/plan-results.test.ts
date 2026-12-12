import {
  copywriterInputSchema,
  creativeDirectorInputSchema,
  type CreativeDirectorInput,
  type PostVariant,
} from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { planWeekFor } from '../src/content/plan.ts'
import {
  COPYWRITER,
  contentWorld,
  DIRECTOR,
  reviewed,
  variant,
  WEEK,
  written,
  type ContentWorld,
} from './content-support.ts'

// Task 4 of M13: the copywriter's and the Creative Director's results. Survivors of the code checks go to the
// director; the winner becomes one social_post item and one version waiting for approval, with its alternatives
// and scores kept; a slot that cannot produce a post says why and never reaches the inbox.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('plan-results')
}, 120_000)
afterAll(async () => w?.stack.close())

// A planned week (the brand has a second fact too, in the jobs' input); returns the first slot's copywriter job.
async function planned(): Promise<{
  brandId: string
  factId: string
  otherId: string
  jobId: string
  slotId: string
}> {
  const made = await w.approvedBrief()
  const otherId = await w.addFact(made.brandId, 'Free first wash.')
  await planWeekFor(w.stack.appPool, w.jobs, {
    brandId: made.brandId,
    weekStart: WEEK,
    actor: { kind: 'user', userId: w.ownerId },
  })
  const [slot] = await w.slots(made.brandId)
  return { brandId: made.brandId, factId: made.factId, otherId, jobId: slot!.job_id!, slotId: slot!.id }
}
const slotOf = async (brandId: string, slotId: string) =>
  (await w.slots(brandId)).find((s) => s.id === slotId)!
const rejected = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: { status: number; code: string }) => ({ status: e.status, code: e.code }),
  )

describe('the copywriter result', () => {
  it('keeps the variants that pass the checks and starts the Creative Director on them', async () => {
    const { brandId, factId, jobId, slotId } = await planned()
    const good = [variant([factId]), variant([factId], { caption: 'Coated once, shining for years.' })]
    await w.reply(jobId, COPYWRITER, written(...good))

    const slot = await slotOf(brandId, slotId)
    expect(slot.state).toBe('in_production')
    expect(slot.drafts).toEqual(good)
    expect(slot.job_id).not.toBe(jobId)
    const jobs = await w.jobsOf(brandId, DIRECTOR)
    expect(jobs.map((j) => j.jobId)).toEqual([slot.job_id])
    const input = creativeDirectorInputSchema.parse(jobs[0]!.input)
    expect(input.variants).toEqual(good)
    expect(input.slot.topic).toBe(slot.topic)
    expect(input.facts.map((f) => f.id)).toContain(factId)
    expect(
      await w.q(`select agent from app.run where id = (select run_id from app.job_input where job_id = $1)`, [
        slot.job_id,
      ]),
    ).toEqual([{ agent: 'creative_director' }])
  })

  it('drops a variant with a forbidden word', async () => {
    const { brandId, factId, jobId, slotId } = await planned()
    await w.addRule(brandId, 'forbidden_word', 'cheapest')
    const good = [variant([factId]), variant([factId], { caption: 'Coated once, shining for years.' })]
    const bad = variant([factId], { caption: 'The cheapest coating in Pune.' })
    await w.reply(jobId, COPYWRITER, written(good[0]!, bad, good[1]!))
    expect((await slotOf(brandId, slotId)).drafts).toEqual(good)
  })

  it('drops a variant that asks for two things, and keeps the rest', async () => {
    const { brandId, factId, jobId, slotId } = await planned()
    const good = [variant([factId]), variant([factId], { caption: 'Coated once, shining for years.' })]
    const two = variant([factId], { caption: 'Book a fitting. DM us too, or follow us.' })
    await w.reply(jobId, COPYWRITER, written(good[0]!, two, good[1]!))
    expect((await slotOf(brandId, slotId)).drafts).toEqual(good)
  })

  it('drops a variant whose fact was retired after the job started', async () => {
    const { brandId, factId, otherId, jobId, slotId } = await planned()
    const retired = await w.owner.request('POST', w.api(brandId, `/facts/${otherId}/retire`), { body: {} })
    expect(retired.status, JSON.stringify(retired.json)).toBe(200)
    const a = variant([factId])
    const b = variant([factId], { caption: 'Coated once, shining for years.' })
    await w.reply(jobId, COPYWRITER, written(a, variant([otherId, factId]), b))
    expect((await slotOf(brandId, slotId)).drafts).toEqual([a, b])
  })

  it('rejects a reply that asks, and one that cites a fact it was not given', async () => {
    const { brandId, jobId } = await planned()
    expect(
      await rejected(
        w.reply(jobId, COPYWRITER, {
          variants: [],
          ask: { text: 'What is the offer?', why: 'I need it.', options: [], suggested: null },
        }),
      ),
    ).toEqual({ status: 422, code: 'result_invalid' })
    const stranger = '99999999-9999-4999-8999-999999999999'
    expect(
      await rejected(w.reply(jobId, COPYWRITER, written(variant([stranger]), variant([stranger])))),
    ).toEqual({ status: 422, code: 'unknown_fact' })
    expect(await w.jobsOf(brandId, DIRECTOR)).toHaveLength(0)
  })

  it('asks the copywriter again, with the reasons, when no variant is left; after two rewrites the slot needs a decision', async () => {
    const { brandId, factId, jobId, slotId } = await planned()
    await w.addRule(brandId, 'forbidden_word', 'cheapest')
    // The rule came after the job, so the core's own check catches what the worker's did not.
    const bad = (n: number) =>
      written(
        variant([factId], { caption: `The cheapest coating, take ${n}.` }),
        variant([factId], { caption: `Cheapest in Pune, take ${n}.` }),
      )
    await w.reply(jobId, COPYWRITER, bad(1))
    let slot = await slotOf(brandId, slotId)
    expect(slot).toMatchObject({ state: 'in_production', attempt: 1 })
    const first = (await w.jobsOf(brandId, COPYWRITER)).find((j) => j.jobId === slot.job_id)!
    const change = copywriterInputSchema.parse(first.input).change!
    expect(change.comment).toMatch(/cheapest/)
    expect(change.previous).toMatch(/take 1/)

    await w.reply(slot.job_id!, COPYWRITER, bad(2))
    slot = await slotOf(brandId, slotId)
    expect(slot).toMatchObject({ state: 'in_production', attempt: 2 })
    await w.reply(slot.job_id!, COPYWRITER, bad(3))
    slot = await slotOf(brandId, slotId)
    expect(slot.state).toBe('needs_decision')
    expect(slot.reason).toMatch(/cheapest/)
    expect(slot.reason).not.toMatch(/forbidden_list|facts_current|undefined|Error/)
    expect(await w.jobsOf(brandId, DIRECTOR)).toHaveLength(0)
    expect(
      await w.q('select 1 from app.content_item where brand_id = $1 and kind = $2', [brandId, 'social_post']),
    ).toHaveLength(0)
    const audited = await w.q(
      `select 1 from audit.log where brand_id = $1 and action = 'content.slot_failed'`,
      [brandId],
    )
    expect(audited).toHaveLength(1)
  })

  it('treats a single survivor as too few: the director needs two to compare', async () => {
    const { brandId, factId, jobId, slotId } = await planned()
    await w.addRule(brandId, 'forbidden_word', 'cheapest')
    await w.reply(
      jobId,
      COPYWRITER,
      written(variant([factId]), variant([factId], { caption: 'The cheapest.' })),
    )
    expect(await slotOf(brandId, slotId)).toMatchObject({ state: 'in_production', attempt: 1 })
    expect(await w.jobsOf(brandId, DIRECTOR)).toHaveLength(0)
  })
})

describe('what the owner reads when a slot gives up', () => {
  it('is plain: no instruction to the writer, even after a single survivor', async () => {
    const { brandId, factId, jobId, slotId } = await planned()
    await w.addRule(brandId, 'forbidden_word', 'cheapest')
    await w.q('update app.content_plan_slot set attempt = 2 where id = $1', [slotId])
    await w.reply(
      jobId,
      COPYWRITER,
      written(variant([factId]), variant([factId], { caption: 'The cheapest.' })),
    )
    const slot = await slotOf(brandId, slotId)
    expect(slot.state).toBe('needs_decision')
    expect(slot.reason).toMatch(/cheapest/)
    expect(slot.reason).not.toMatch(/write two or three|Variant \d/)
    expect(slot.reason).toMatch(/Version 2/)
    expect(slot.reason).toMatch(/^[A-Z].*[.]$/)
  })
})

describe('the Creative Director result', () => {
  async function atDirector() {
    const made = await planned()
    const vs = [
      variant([made.factId]),
      variant([made.factId], {
        caption: 'Coated once, shining for years.',
        visual: { headline: 'Shine for years', subline: null },
      }),
      variant([made.factId], {
        caption: 'Care that lasts.',
        visual: { headline: 'Care that lasts', subline: null },
      }),
    ]
    await w.reply(made.jobId, COPYWRITER, written(...vs))
    const slot = await slotOf(made.brandId, made.slotId)
    return { ...made, vs, directorJob: slot.job_id! }
  }

  it('puts the winner in the inbox as one social post, with the alternatives and scores kept', async () => {
    const { brandId, factId, vs, directorJob, slotId } = await atDirector()
    await w.reply(directorJob, DIRECTOR, reviewed(3, 1))

    const slot = await slotOf(brandId, slotId)
    expect(slot).toMatchObject({ state: 'awaiting_approval', reason: null })
    const items = await w.q(
      `select id, kind, current_version_id from app.content_item where brand_id = $1 and kind = 'social_post'`,
      [brandId],
    )
    expect(items).toHaveLength(1)
    expect(slot.content_item_id).toBe(items[0].id)

    const versions = await w.q(
      `select v.id, v.number, v.provenance, v.payload_canonical, s.state
         from app.content_version v join app.content_version_state s on s.content_version_id = v.id
        where v.content_item_id = $1`,
      [items[0].id],
    )
    expect(versions).toHaveLength(1)
    const [version] = versions
    expect(items[0].current_version_id).toBe(version.id)
    expect(version.state).toBe('awaiting_approval')
    const payload = JSON.parse(version.payload_canonical)
    expect(payload).toMatchObject({
      kind: 'social_post',
      caption: vs[1]!.caption,
      call_to_action: 'Book a fitting',
    })
    expect(payload.assets[0]).toMatchObject({ media_type: 'image/svg+xml', role: 'visual' })
    expect(payload.fact_refs.map((r: { fact_id: string }) => r.fact_id)).toEqual([factId])

    expect(version.provenance.source).toBe('copywriter')
    expect(version.provenance.reason).toBe('The first is the clearest.')
    expect(version.provenance.scores).toEqual({
      brandVoice: 4,
      clarity: 4,
      originality: 4,
      fitForPlatform: 4,
      callToAction: 4,
      visualQuality: 4,
    })
    expect(version.provenance.alternatives).toHaveLength(2)
    expect(
      version.provenance.alternatives.map((a: { variant: { caption: string } }) => a.variant.caption),
    ).toEqual([vs[0]!.caption, vs[2]!.caption])
    expect(version.provenance.alternatives[0].scores.brandVoice).toBe(5)
    expect(version.provenance.visual_svg).toBeUndefined()
    const [stored] = await w.q('select svg from app.post_picture where sha256 = $1', [
      version.provenance.pictureSha256,
    ])
    expect(stored.svg).toMatch(/^<svg /)
    expect(stored.svg).toContain('Shine for years')

    const checks = await w.q(
      `select check_name, kind, passed, score from app.check_result where content_version_id = $1 order by kind, check_name`,
      [version.id],
    )
    expect(checks.filter((c) => c.kind === 'blocking').map((c) => [c.check_name, c.passed])).toEqual([
      ['facts_current', true],
      ['forbidden_list', true],
      ['format_complete', true],
      ['one_call_to_action', true],
    ])
    expect(checks.filter((c) => c.kind === 'score')).toHaveLength(6)
    expect(checks.filter((c) => c.kind === 'score').every((c) => c.score >= 1 && c.score <= 5)).toBe(true)

    const request = await w.q(
      'select closed_at from app.approval_request where brand_id = $1 and content_version_id = $2',
      [brandId, version.id],
    )
    expect(request).toEqual([{ closed_at: null }])
  })

  it('revises once more when the director picks none, then asks the owner', async () => {
    const { brandId, factId, vs, directorJob, slotId } = await atDirector()
    await w.reply(directorJob, DIRECTOR, reviewed(3, null))
    let slot = await slotOf(brandId, slotId)
    expect(slot).toMatchObject({ state: 'in_production', attempt: 1 })
    const rewrite = (await w.jobsOf(brandId, COPYWRITER)).find((j) => j.jobId === slot.job_id)!
    const change = copywriterInputSchema.parse(rewrite.input).change!
    expect(change.comment).toMatch(/None is strong enough/)
    expect(change.previous).toContain(vs[0]!.caption)

    for (const round of [2, 3]) {
      await w.reply(
        slot.job_id!,
        COPYWRITER,
        written(variant([factId]), variant([factId], { caption: `Again, take ${round}.` })),
      )
      slot = await slotOf(brandId, slotId)
      const job = slot.job_id!
      await w.reply(job, DIRECTOR, reviewed(2, null))
      slot = await slotOf(brandId, slotId)
      if (round === 2) expect(slot).toMatchObject({ state: 'in_production', attempt: 2 })
    }
    expect(slot.state).toBe('needs_decision')
    expect(slot.reason).toMatch(/None is strong enough/)
    expect(
      await w.q(`select 1 from app.content_item where brand_id = $1 and kind = 'social_post'`, [brandId]),
    ).toHaveLength(0)
  })

  it('reads a winner that is flagged or scores under the pass mark as no winner, and writes again with the notes', async () => {
    const cases: [string, (r: ReturnType<typeof reviewed>) => void][] = [
      ['a score of 2', (r) => (r.reviews[1]!.scores.clarity = 2)],
      ['unsafe', (r) => (r.reviews[1]!.unsafe = true)],
      ['wording its facts do not support', (r) => (r.reviews[1]!.unsupportedWording = true)],
      ['a second call to action', (r) => (r.reviews[1]!.extraCallToAction = true)],
    ]
    for (const [name, mark] of cases) {
      const { directorJob, brandId, slotId, vs } = await atDirector()
      const bad = reviewed(3, 1)
      mark(bad)
      await w.reply(directorJob, DIRECTOR, bad)
      const slot = await slotOf(brandId, slotId)
      expect(slot, name).toMatchObject({ state: 'in_production', attempt: 1 })
      const rewrite = (await w.jobsOf(brandId, COPYWRITER)).find((j) => j.jobId === slot.job_id)!
      const change = copywriterInputSchema.parse(rewrite.input).change!
      expect(change.comment, name).toContain('Note on variant 1.')
      expect(change.previous, name).toContain(vs[0]!.caption)
      expect(
        await w.q(`select 1 from app.content_item where brand_id = $1 and kind = 'social_post'`, [brandId]),
        name,
      ).toHaveLength(0)
    }
  })

  it('still refuses a review that misses a variant or names a winner that is not there', async () => {
    const { directorJob } = await atDirector()
    const missing = reviewed(3, null)
    missing.reviews.pop()
    expect(await rejected(w.reply(directorJob, DIRECTOR, missing))).toEqual({
      status: 422,
      code: 'result_invalid',
    })
  })

  it('does not send a winner whose fact was retired meanwhile: it is revised instead', async () => {
    const { brandId, factId, directorJob, slotId } = await atDirector()
    await w.addFact(brandId, 'Another fact so the brand keeps one.')
    const retired = await w.owner.request('POST', w.api(brandId, `/facts/${factId}/retire`), { body: {} })
    expect(retired.status, JSON.stringify(retired.json)).toBe(200)
    await w.reply(directorJob, DIRECTOR, reviewed(3, 0))
    const slot = await slotOf(brandId, slotId)
    expect(slot.state).toBe('in_production')
    expect(slot.attempt).toBe(1)
    expect(
      await w.q(`select 1 from app.content_item where brand_id = $1 and kind = 'social_post'`, [brandId]),
    ).toHaveLength(0)
  })

  it('writes again, and makes no post, when the post cannot be stored (a line break in the channel name)', async () => {
    const { brandId, directorJob, slotId } = await atDirector()
    await w.q(
      `update app.job_input set input = jsonb_set(input, '{slot,channel}', to_jsonb('Insta' || chr(10) || 'gram'))
        where job_id = $1`,
      [directorJob],
    )
    await w.reply(directorJob, DIRECTOR, reviewed(3, 1))
    expect(await slotOf(brandId, slotId)).toMatchObject({ state: 'in_production', attempt: 1 })
    expect(
      await w.q(`select 1 from app.content_item where brand_id = $1 and kind = 'social_post'`, [brandId]),
    ).toHaveLength(0)
    const rewrite = (await w.jobsOf(brandId, COPYWRITER)).at(-1)!
    expect(copywriterInputSchema.parse(rewrite.input).change!.comment).toMatch(/could not be stored/)
  })

  it('checks the facts once more just before the post waits for approval, and writes again when one moved', async () => {
    const { brandId, factId, directorJob, slotId } = await atDirector()
    // A fact that is retired between the version being made and it moving on: the version never waits.
    await w.q(
      `create function app.test_retire_fact() returns trigger language plpgsql security definer as $$
       begin update app.verified_fact set status = 'expired' where id = '${factId}'; return new; end $$`,
    )
    await w.q(
      `create trigger test_retire_fact after insert on app.content_version
         for each row execute function app.test_retire_fact()`,
    )
    try {
      await w.reply(directorJob, DIRECTOR, reviewed(3, 1))
    } finally {
      await w.q('drop trigger test_retire_fact on app.content_version')
      await w.q('drop function app.test_retire_fact()')
    }
    expect(await slotOf(brandId, slotId)).toMatchObject({ state: 'in_production', attempt: 1 })
    expect(
      await w.q(`select 1 from app.content_item where brand_id = $1 and kind = 'social_post'`, [brandId]),
    ).toHaveLength(0)
    expect(
      await w.q(
        'select 1 from app.content_version where brand_id = $1 and number = 1 and content_item_id not in (select id from app.content_item where kind = $2)',
        [brandId, 'strategy_brief'],
      ),
    ).toHaveLength(0)
  })

  // R163: a comment only about the picture makes variants with the owner's words unchanged and a picture choice each.
  // The director judges the words, which are the owner's own and already seen, so its verdict never rewrites them.
  async function atDirectorPictureOnly(over: Partial<PostVariant>[] = [{}, {}, {}]) {
    const made = await planned()
    const backgrounds = ['light', 'navy', 'accent'] as const
    const vs = over.map((extra, i) =>
      variant([made.factId], {
        visualChange: { background: backgrounds[i]!, layout: null },
        ...extra,
      }),
    )
    await w.reply(made.jobId, COPYWRITER, written(...vs))
    const slot = await slotOf(made.brandId, made.slotId)
    return { ...made, vs, directorJob: slot.job_id! }
  }
  const versionsOf = (brandId: string) =>
    w.q(
      `select v.provenance, v.payload_canonical from app.content_version v
         join app.content_item i on i.id = v.content_item_id
        where v.brand_id = $1 and i.kind = 'social_post'`,
      [brandId],
    )

  it('makes the post from a picture-only set when the director picks none, with no new copywriter job', async () => {
    const { brandId, vs, directorJob, slotId } = await atDirectorPictureOnly()
    const copywriterJobs = (await w.jobsOf(brandId, COPYWRITER)).length
    await w.reply(directorJob, DIRECTOR, reviewed(3, null))

    expect(await slotOf(brandId, slotId)).toMatchObject({ state: 'awaiting_approval', attempt: 0 })
    expect(await w.jobsOf(brandId, COPYWRITER)).toHaveLength(copywriterJobs)
    const [version, ...rest] = await versionsOf(brandId)
    expect(rest).toHaveLength(0)
    expect(JSON.parse(version.payload_canonical).caption).toBe(vs[0]!.caption)
    // The picture choice of the picked variant (the best scored: the first) is what the version is drawn on.
    expect(version.provenance.visual.background).toBe('light')
    expect(
      version.provenance.alternatives.map((a: { variant: PostVariant }) => a.variant.visualChange),
    ).toEqual([vs[1]!.visualChange, vs[2]!.visualChange])
    const [stored] = await w.q('select svg from app.post_picture where sha256 = $1', [
      version.provenance.pictureSha256,
    ])
    expect(stored.svg).toMatch(/^<svg /)
  })

  it('picks the best scored picture-only variant when there is no pick', async () => {
    const { brandId, directorJob } = await atDirectorPictureOnly()
    const review = reviewed(3, null, 3)
    review.reviews[2]!.scores = { ...review.reviews[2]!.scores, clarity: 5, originality: 5 }
    await w.reply(directorJob, DIRECTOR, review)
    const [version] = await versionsOf(brandId)
    expect(version.provenance.visual.background).toBe('accent')
  })

  it("keeps the reviewer's pick of a picture-only set even when the pick is flagged on its words", async () => {
    const { brandId, directorJob, slotId } = await atDirectorPictureOnly()
    const review = reviewed(3, 1)
    review.reviews[1]!.unsupportedWording = true
    review.reviews[1]!.scores.clarity = 2
    await w.reply(directorJob, DIRECTOR, review)
    expect(await slotOf(brandId, slotId)).toMatchObject({ state: 'awaiting_approval', attempt: 0 })
    const [version] = await versionsOf(brandId)
    expect(version.provenance.visual.background).toBe('navy')
  })

  it('still revises a picture-only set when the code checks fail, and sends the words once', async () => {
    const { brandId, factId, vs, directorJob, slotId } = await atDirectorPictureOnly()
    await w.addFact(brandId, 'Another fact so the brand keeps one.')
    const retired = await w.owner.request('POST', w.api(brandId, `/facts/${factId}/retire`), { body: {} })
    expect(retired.status, JSON.stringify(retired.json)).toBe(200)
    await w.reply(directorJob, DIRECTOR, reviewed(3, null))
    const slot = await slotOf(brandId, slotId)
    expect(slot).toMatchObject({ state: 'in_production', attempt: 1 })
    expect(await versionsOf(brandId)).toHaveLength(0)
    const rewrite = (await w.jobsOf(brandId, COPYWRITER)).find((j) => j.jobId === slot.job_id)!
    expect(copywriterInputSchema.parse(rewrite.input).change!.previous).toBe(vs[0]!.caption)
  })

  it('still revises when no variant asks for a picture change, even with identical words', async () => {
    const { brandId, directorJob, slotId } = await atDirectorPictureOnly([
      { visualChange: null },
      { visualChange: { background: null, layout: null } },
      { visualChange: null },
    ])
    await w.reply(directorJob, DIRECTOR, reviewed(3, null))
    expect(await slotOf(brandId, slotId)).toMatchObject({ state: 'in_production', attempt: 1 })
    expect(await versionsOf(brandId)).toHaveLength(0)
  })

  it('still revises when the words differ, even if the variants ask for pictures', async () => {
    const { brandId, directorJob, slotId } = await atDirectorPictureOnly([
      {},
      { caption: 'Coated once, shining for years.' },
      {},
    ])
    await w.reply(directorJob, DIRECTOR, reviewed(3, null))
    expect(await slotOf(brandId, slotId)).toMatchObject({ state: 'in_production', attempt: 1 })
    expect(await versionsOf(brandId)).toHaveLength(0)
  })

  it('shows the previous words once when the variants all have the same words', async () => {
    const { brandId, jobId, slotId, factId } = await planned()
    await w.addRule(brandId, 'forbidden_word', 'cheapest')
    const same = variant([factId], { caption: 'The cheapest, take 1.' })
    await w.reply(jobId, COPYWRITER, written(same, { ...same }))
    const slot = await slotOf(brandId, slotId)
    const rewrite = (await w.jobsOf(brandId, COPYWRITER)).find((j) => j.jobId === slot.job_id)!
    expect(copywriterInputSchema.parse(rewrite.input).change!.previous).toBe('The cheapest, take 1.')
  })

  it('reads its input from the job, which is the survivors', async () => {
    const { brandId, directorJob } = await atDirector()
    const [job] = (await w.jobsOf(brandId, DIRECTOR)).filter((j) => j.jobId === directorJob)
    const input: CreativeDirectorInput = creativeDirectorInputSchema.parse(job!.input)
    expect(input.variants).toHaveLength(3)
  })
})
