import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { channelOfPayload, variantOfPayload } from '../src/content/post-checks.ts'
import { planWeekFor } from '../src/content/plan.ts'
import { contentWorld, WEEK, type ContentWorld } from './content-support.ts'
import {
  approveVia,
  CLEAN,
  contentPath,
  editVia,
  versionsOf,
  viewerOf,
  waitingPost,
  writeSlot,
} from './post-support.ts'

// Task 3 of M14: editing a post makes the next version, and the four code checks run on it again before it can
// wait for approval. The owner's approval is then of the new version's hash.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('post-edit')
}, 120_000)
afterAll(async () => w?.stack.close())

interface Prov {
  visual: { headline: string; subline: string | null; colours: string; photo: boolean }
  pictureSha256: string
  alternatives: { photoId: string | null; variant: { visual: { headline: string } } }[]
  facts: { sources: unknown }[]
}

async function svgOf(sha: string): Promise<string> {
  expect(sha).toMatch(/^[0-9a-f]{64}$/)
  return (await w.q('select svg from app.post_picture where sha256 = $1', [sha]))[0].svg as string
}

describe('editing a waiting post', () => {
  it('makes version 2 that waits with four passing checks, and the old version is superseded', async () => {
    const post = await waitingPost(w)
    const reply = await editVia(w.owner, post, CLEAN)
    expect(reply.status, JSON.stringify(reply.json)).toBe(201)
    expect(reply.json).toMatchObject({ number: 2, state: 'awaiting_approval', failed: [] })

    const versions = await versionsOf(w, post)
    expect(versions.map((v) => [v.number, v.state])).toEqual([
      [1, 'superseded'],
      [2, 'awaiting_approval'],
    ])
    const checks = versions[1]!.checks.filter((c) => c.kind === 'blocking')
    expect(checks.map((c) => c.name).sort()).toEqual([
      'facts_current',
      'forbidden_list',
      'format_complete',
      'one_call_to_action',
    ])
    expect(checks.every((c) => c.passed === true)).toBe(true)
    // The writers' scores are not carried over: an edited version shows code checks only.
    expect(versions[1]!.checks.filter((c) => c.kind === 'score')).toHaveLength(0)
    expect(versions[1]!.payload).toMatchObject({
      caption: CLEAN.caption,
      hashtags: ['ceramic'],
      call_to_action: 'Book a fitting',
      kind: 'social_post',
    })
    const provenance = versions[1]!.provenance as Record<string, unknown>
    expect(provenance.edited).toMatchObject({ fromVersionId: post.versionId })
    expect(provenance.scores).toBeUndefined()
    expect(provenance.reason).toBeUndefined()
    expect(provenance.pictureSha256).toBe((versions[0]!.provenance as Record<string, unknown>).pictureSha256)
    expect(provenance.visual_svg).toBeUndefined()
    expect(provenance.alternatives).toEqual((versions[0]!.provenance as Record<string, unknown>).alternatives)
    expect(provenance.facts).toEqual((versions[0]!.provenance as Record<string, unknown>).facts)
    // The facts and the picture are the writer's: the payload cites the same facts.
    expect(versions[1]!.payload.fact_refs).toEqual(versions[0]!.payload.fact_refs)
    expect(versions[1]!.payload.assets).toEqual(versions[0]!.payload.assets)
    expect(
      await w.q(`select action from audit.log where action = 'content.post_edited' and subject = $1`, [
        versions[1]!.id,
      ]),
    ).toHaveLength(1)
  })

  it('approving the old hash is a stale_hash; the new hash approves', async () => {
    const post = await waitingPost(w)
    const edited = await editVia(w.owner, post, CLEAN)
    expect(edited.status).toBe(201)
    const old = await approveVia(w, w.owner, post)
    expect(old.status).toBe(409)
    expect(old.json.error.code).toBe('stale_hash')
    const versions = await versionsOf(w, post)
    const fresh = { ...post, versionId: versions[1]!.id, hash: versions[1]!.hash }
    const ok = await approveVia(w, w.owner, fresh)
    expect(ok.status, JSON.stringify(ok.json)).toBe(201)
    const [row] = await w.q(`select a.version_hash from app.approval a where a.content_version_id = $1`, [
      fresh.versionId,
    ])
    expect(row.version_hash).toBe(fresh.hash)
  })

  it('an edit that adds a second call to action ends check_failed, with the reason', async () => {
    const post = await waitingPost(w)
    const reply = await editVia(w.owner, post, { ...CLEAN, caption: 'Coated once. DM us for a quote.' })
    expect(reply.status, JSON.stringify(reply.json)).toBe(201)
    expect(reply.json.state).toBe('check_failed')
    expect(reply.json.failed).toHaveLength(1)
    expect(reply.json.failed[0]).toMatch(/dm us/i)
    const versions = await versionsOf(w, post)
    expect(versions.map((v) => v.state)).toEqual(['superseded', 'check_failed'])
    const failed = versions[1]!.checks.filter((c) => c.kind === 'blocking' && c.passed === false)
    expect(failed.map((c) => c.name)).toEqual(['one_call_to_action'])
    expect(failed[0]!.detail.reason).toBe(reply.json.failed[0])
    // A check_failed version cannot be approved.
    const tryApprove = await approveVia(
      w,
      w.owner,
      { ...post, versionId: versions[1]!.id },
      versions[1]!.hash,
    )
    expect(tryApprove.status).toBe(409)
    // ... and a clean edit of it makes version 3 that waits.
    const again = await editVia(w.owner, post, CLEAN)
    expect(again.json).toMatchObject({ number: 3, state: 'awaiting_approval', failed: [] })
  })

  it('refuses a word from the safety rules', async () => {
    const post = await waitingPost(w)
    await w.addRule(post.brandId, 'forbidden_word', 'cheapest')
    const reply = await editVia(w.owner, post, { ...CLEAN, caption: 'The cheapest coating in Pune.' })
    expect(reply.status).toBe(201)
    expect(reply.json.state).toBe('check_failed')
    const versions = await versionsOf(w, post)
    expect(
      versions[1]!.checks.filter((c) => c.kind === 'blocking' && c.passed === false).map((c) => c.name),
    ).toEqual(['forbidden_list'])
  })

  it('fails facts_current when the fact it cites has been retired since', async () => {
    const post = await waitingPost(w)
    // A first edit that fails a check leaves a check_failed version, which retiring a fact does not invalidate.
    const first = await editVia(w.owner, post, { ...CLEAN, caption: 'Coated once. DM us for a quote.' })
    expect(first.json.state).toBe('check_failed')
    const other = await w.addFact(post.brandId, 'Free first wash.')
    expect(other).toBeTruthy()
    const retired = await w.owner.request(
      'POST',
      `/api/v1/brands/${post.brandId}/onboarding/facts/${post.factId}/retire`,
      {
        body: {},
      },
    )
    expect(retired.status, JSON.stringify(retired.json)).toBe(200)
    const second = await editVia(w.owner, post, CLEAN)
    expect(second.status).toBe(201)
    expect(second.json.state).toBe('check_failed')
    const versions = await versionsOf(w, post)
    expect(
      versions[2]!.checks.filter((c) => c.kind === 'blocking' && c.passed === false).map((c) => c.name),
    ).toContain('facts_current')
  })

  it('refuses an edit made on a version that is no longer the current one: 409 stale_hash, nothing is written', async () => {
    const post = await waitingPost(w)
    const first = await editVia(w.owner, post, CLEAN)
    expect(first.status).toBe(201)
    // The screen still showed version 1 when the person pressed save.
    const stale = await editVia(w.owner, post, {
      ...CLEAN,
      caption: 'A later edit.',
      versionId: post.versionId,
      hash: post.hash,
    })
    expect(stale.status, JSON.stringify(stale.json)).toBe(409)
    expect(stale.json.error.code).toBe('stale_hash')
    expect(await versionsOf(w, post)).toHaveLength(2)
  })

  it('refuses the current version named with a wrong hash, and an edit that names no version', async () => {
    const post = await waitingPost(w)
    const wrong = await editVia(w.owner, post, { ...CLEAN, hash: 'sha256:not-the-hash' })
    expect(wrong.status).toBe(409)
    expect(wrong.json.error.code).toBe('stale_hash')
    const bare = await w.owner.request('POST', contentPath(post.brandId, `/${post.itemId}/post-edit`), {
      body: CLEAN,
    })
    expect(bare.status).toBe(400)
    expect(await versionsOf(w, post)).toHaveLength(1)
  })

  it('an approver may edit; a viewer gets 403 and nothing is written', async () => {
    const post = await waitingPost(w)
    const viewer = await viewerOf(w, post.brandId, 'edit')
    const refused = await editVia(viewer, post, CLEAN)
    expect(refused.status).toBe(403)
    expect(await versionsOf(w, post)).toHaveLength(1)
    const ok = await editVia(w.approver, post, CLEAN)
    expect(ok.status, JSON.stringify(ok.json)).toBe(201)
  })

  it('refuses extra keys, so the facts and the picture cannot be changed', async () => {
    const post = await waitingPost(w)
    for (const extra of [
      { fact_refs: [] },
      { factIds: [post.factId] },
      { visual: { headline: 'x', subline: null } },
      { title: 'x' },
    ]) {
      const reply = await editVia(w.owner, post, { ...CLEAN, ...extra })
      expect(reply.status, JSON.stringify(extra)).toBe(400)
    }
    expect(await versionsOf(w, post)).toHaveLength(1)
  })

  it('refuses a caption over the limit, and a hashtag with a line break', async () => {
    const post = await waitingPost(w)
    expect((await editVia(w.owner, post, { ...CLEAN, caption: 'x'.repeat(2201) })).status).toBe(400)
    expect((await editVia(w.owner, post, { ...CLEAN, hashtags: ['a\nb'] })).status).toBe(400)
    expect((await editVia(w.owner, post, { ...CLEAN, callToAction: '' })).status).toBe(400)
  })

  it('refuses a post that is no longer waiting, and the generic route refuses a post', async () => {
    const post = await waitingPost(w)
    const approved = await approveVia(w, w.owner, post)
    expect(approved.status).toBe(201)
    const late = await editVia(w.owner, post, CLEAN)
    expect(late.status).toBe(409)
    expect(late.json.error.code).toBe('not_editable')

    const other = await waitingPost(w)
    const versions = await versionsOf(w, other)
    const generic = await w.owner.request('POST', contentPath(other.brandId, `/${other.itemId}/versions`), {
      body: {
        kind: 'social_post',
        language: 'en',
        title: 'x',
        body: [{ type: 'paragraph', text: 'Hi' }],
        caption: 'Hi',
        call_to_action: 'Call',
        fact_refs: versions[0]!.payload.fact_refs,
      },
    })
    expect(generic.status).toBe(409)
    expect(generic.json.error.code).toBe('use_post_edit')
  })

  it('refuses the edit of an item that is not a post', async () => {
    const made = await w.approvedBrief({ team: true })
    const reply = await editVia(w.owner, { brandId: made.brandId, itemId: made.itemId }, CLEAN)
    expect(reply.status).toBe(400)
    expect(reply.json.error.code).toBe('not_a_post')
  })
})

describe('a post as the writers made it', () => {
  it('renders in the brand colours when they are set, the standard ones when not; alternatives carry a picture and facts carry sources', async () => {
    const plain = await waitingPost(w)
    const plainVersions = await versionsOf(w, plain)
    const p = plainVersions[0]!.provenance as unknown as Prov
    expect(p.visual).toEqual({
      headline: 'Open since 2019',
      subline: 'Care for your car',
      colours: 'default',
      palette: { background: '#14213d', text: '#ffffff', accent: '#fca311' },
      photo: false,
      photoWarning: expect.stringMatching(/^No photo yet/),
    })
    expect(await svgOf(p.pictureSha256)).toContain('fill="#14213d"')

    // Colours set before the week is written (as the owner does in Settings).
    const made = await w.approvedBrief({ team: true })
    await w.q(`update app.brand set post_colours = $2::jsonb where id = $1`, [
      made.brandId,
      JSON.stringify({ background: '#112233', text: '#ffffff', accent: '#ff8800' }),
    ])
    await planWeekFor(w.stack.appPool, w.jobs, {
      brandId: made.brandId,
      weekStart: WEEK,
      actor: { kind: 'user', userId: w.ownerId },
    })
    const own = await writeSlot(w, made.brandId, made.factId, 0, 'Open since 2019, in our own colours.')
    const ownVersions = await versionsOf(w, own)
    const q = ownVersions[0]!.provenance as unknown as Prov
    expect(q.visual.colours).toBe('brand')
    const qSvg = await svgOf(q.pictureSha256)
    expect(qSvg).toContain('fill="#112233"')
    expect(qSvg).not.toContain('#14213d')
    // The alternative keeps no picture; it is drawn when asked for, in the same colours.
    expect(q.alternatives).toHaveLength(1)
    const alternative = q.alternatives[0]!
    expect((alternative as Record<string, unknown>).visual_svg).toBeUndefined()
    const drawn = await w.owner.request(
      'GET',
      `/api/v1/brands/${made.brandId}/content/${own.itemId}/versions/${own.versionId}/alternatives/0/picture`,
    )
    expect(drawn.status).toBe(200)
    expect(drawn.text).toContain('fill="#112233"')
    expect(drawn.text).toContain(alternative.variant.visual.headline)
    // Each fact says where it came from.
    expect(q.facts).toHaveLength(1)
    const sources = q.facts[0]!.sources
    expect(Array.isArray(sources)).toBe(true)
    expect((sources as unknown[]).every((s) => typeof s === 'string')).toBe(true)
  })

  it('a colour set that is not valid is ignored and the standard colours are used', async () => {
    const made = await w.approvedBrief({ team: true })
    await w.q(`update app.brand set post_colours = $2::jsonb where id = $1`, [
      made.brandId,
      JSON.stringify({ background: '#eeeeee', text: '#ffffff', accent: '#ff8800' }),
    ])
    await planWeekFor(w.stack.appPool, w.jobs, {
      brandId: made.brandId,
      weekStart: WEEK,
      actor: { kind: 'user', userId: w.ownerId },
    })
    const post = await writeSlot(w, made.brandId, made.factId, 0, 'Plain colours it is.')
    const p = (await versionsOf(w, post))[0]!.provenance as unknown as Prov
    expect(p.visual.colours).toBe('default')
  })
})

describe('variantOfPayload', () => {
  const payload = {
    kind: 'social_post',
    title: 'instagram post: Open since 2019',
    caption: 'Hello',
    hashtags: ['a'],
    call_to_action: 'Call',
    fact_refs: [{ fact_id: 'f1', text_hash: 'sha256:x' }],
    assets: [{ alt: 'Open since 2019. Care for your car' }],
  }
  it('reads the headline and subline from the provenance when it has them', () => {
    expect(variantOfPayload(payload, { visual: { headline: 'H', subline: 'S' } })).toEqual({
      caption: 'Hello',
      hashtags: ['a'],
      callToAction: 'Call',
      factIds: ['f1'],
      visual: { headline: 'H', subline: 'S' },
    })
  })
  it('falls back to the title and the picture description for a post made before M14', () => {
    expect(variantOfPayload(payload, null).visual).toEqual({
      headline: 'Open since 2019',
      subline: 'Care for your car',
    })
    expect(variantOfPayload({ ...payload, assets: undefined, hashtags: undefined }, null)).toMatchObject({
      hashtags: [],
      visual: { headline: 'Open since 2019', subline: null },
    })
    expect(channelOfPayload(payload)).toBe('instagram')
  })
})
