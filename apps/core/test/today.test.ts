import { withBrand } from '@mkt/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readToday } from '../src/content/today.ts'
import { markDead } from '../src/jobs/dead.ts'
import { createVersion, moveState } from '../src/content/versions.ts'
import { contentWorld, TEST_NOW, type ContentWorld } from './content-support.ts'
import { contentPath, editVia, viewerOf, waitingPost, writeSlot } from './post-support.ts'

// Task 5 of M14: what waits for the owner, in one read for the Today block of Home.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('today')
}, 120_000)
afterAll(async () => w?.stack.close())

const today = (client: ContentWorld['owner'], brandId: string) =>
  client.request('GET', contentPath(brandId, '/today'))

describe('GET content/today', () => {
  it('lists a passed post with its picture, a check-failed edited post with its reason, and a slot that needs a decision', async () => {
    const first = await waitingPost(w, 'A caption that passed.')
    const { brandId, factId } = first
    const second = await writeSlot(w, brandId, factId, 1, 'A caption to spoil.')
    const spoiled = await editVia(w.owner, second, {
      caption: 'Coated once. DM us for a quote.',
      hashtags: [],
      callToAction: 'Book a fitting',
    })
    expect(spoiled.json.state).toBe('check_failed')
    const third = (await w.slots(brandId))[2]!
    await w.q(`update pgboss.job set state = 'failed' where id = $1`, [third.job_id])
    await markDead(w.jobs, third.job_id!)

    const reply = await today(w.owner, brandId)
    expect(reply.status, JSON.stringify(reply.json)).toBe(200)
    const body = reply.json
    expect(body.more).toBe(0)
    expect(body.cards).toHaveLength(3)
    const [passed, failed, undecided] = body.cards
    expect(passed).toMatchObject({
      itemId: first.itemId,
      versionId: first.versionId,
      hash: first.hash,
      hashScheme: 'cv1',
      kind: 'social_post',
      channel: 'Instagram',
      check: { passed: true, reason: null },
      oneTap: true,
      overdue: false,
    })
    expect(passed.title).toMatch(/post: Open since 2019/)
    expect(passed.caption).toBe('A caption that passed.')
    expect(passed.hashtags).toEqual(expect.any(Array))
    expect(passed.callToAction).toBe('Book a fitting')
    expect(passed.picture).toMatch(/\/versions\/[0-9a-f-]+\/picture$/)
    expect(passed.thumbnail).toBeUndefined()
    expect(passed.day).toMatch(/^2026-12-0\d$/)
    expect(passed.waitingSince).toEqual(expect.any(String))
    // Passed first; then the ones that need a person.
    expect(failed).toMatchObject({
      itemId: second.itemId,
      check: { passed: false },
      oneTap: false,
    })
    expect(failed.check.reason).toMatch(/dm us/i)
    expect(failed.versionId).toBe(spoiled.json.versionId)
    expect(undecided).toMatchObject({
      itemId: null,
      versionId: null,
      hash: null,
      check: { passed: false, reason: 'The writer stopped before it finished.' },
      oneTap: false,
      caption: '',
      hashtags: [],
      callToAction: null,
    })
    expect(body.bulk).toEqual({ allowed: true, count: 1 })
    expect(body.beingWritten).toBe(0)
    expect(body.plannedThisWeek).toBe(true)
    expect(body.autoPlan).toBe(false)
    expect(body.autoPlanNote).toBeNull()
  })

  it('shows the whole caption with its line breaks, the hashtags and the call to action, and counts the slots still being written', async () => {
    const long = `${'Word '.repeat(60).trim()}\n\nSecond paragraph, after a blank line.`
    const { brandId } = await waitingPost(w, long)
    const body = (await today(w.owner, brandId)).json
    // Everything the approval covers is on the card: nothing is clipped.
    expect(body.cards[0].caption).toBe(long)
    expect(body.cards[0].caption.length).toBeGreaterThan(140)
    expect(body.cards[0].callToAction).toBe('Book a fitting')
    expect(body.cards[0]).not.toHaveProperty('summary')
    expect(body.beingWritten).toBe(2)
  })

  it('shows the hashtags of an edited post as typed', async () => {
    const post = await waitingPost(w)
    const edited = await editVia(w.owner, post, {
      caption: 'Coated once, shining for years.',
      hashtags: ['ceramic', 'pune'],
      callToAction: 'Book a fitting',
    })
    expect(edited.status).toBe(201)
    const card = (await today(w.owner, post.brandId)).json.cards[0]
    expect(card.hashtags).toEqual(['ceramic', 'pune'])
    expect(card.callToAction).toBe('Book a fitting')
  })

  it('shows nothing of another brand', async () => {
    const mine = await waitingPost(w, 'Mine.')
    const other = await w.fresh({ team: true })
    const body = (await today(w.owner, other.brandId)).json
    expect(body.cards).toEqual([])
    expect(JSON.stringify((await today(w.owner, mine.brandId)).json)).not.toContain(other.brandId)
  })

  it('has a brief card without one-tap for the platform owner, and none for an approver', async () => {
    const made = await w.withBrief({ team: true })
    const owner = (await today(w.owner, made.brandId)).json
    expect(owner.cards).toHaveLength(1)
    expect(owner.cards[0]).toMatchObject({ itemId: made.itemId, kind: 'strategy_brief', oneTap: false })
    expect(owner.bulk).toEqual({ allowed: true, count: 0 })
    expect((await today(w.approver, made.brandId)).json.cards).toEqual([])
  })

  it('answers an empty brand with its counts, and turns one-tap off when the brand allows no kind', async () => {
    const { brandId } = await w.fresh({ team: true })
    const empty = (await today(w.owner, brandId)).json
    expect(empty).toEqual({
      cards: [],
      more: 0,
      ready: [],
      readyMore: 0,
      posted: [],
      bulk: { allowed: true, count: 0 },
      beingWritten: 0,
      plannedThisWeek: false,
      autoPlan: false,
      autoPlanNote: null,
    })
    const post = await waitingPost(w)
    await w.owner.request('PATCH', `/api/v1/brands/${post.brandId}/approval-settings`, {
      body: { bulkKinds: [] },
    })
    const none = (await today(w.owner, post.brandId)).json
    expect(none.bulk).toEqual({ allowed: false, count: 0 })
    expect(none.cards[0].oneTap).toBe(false)
  })

  it('carries the weekly plan note, and refuses a viewer', async () => {
    const { brandId } = await w.fresh({ team: true })
    await w.q('update app.brand set auto_plan = true, auto_plan_note = $2 where id = $1', [
      brandId,
      'The strategy brief is not approved yet.',
    ])
    const body = (await today(w.owner, brandId)).json
    expect(body.autoPlan).toBe(true)
    expect(body.autoPlanNote).toBe('The strategy brief is not approved yet.')
    const viewer = await viewerOf(w, brandId, 'today')
    expect((await today(viewer, brandId)).status).toBe(403)
  })

  it('shows at most 30 cards and says how many more there are', async () => {
    const { brandId } = await w.fresh({ team: true })
    await withBrand(w.stack.appPool, brandId, async (client) => {
      for (let i = 0; i < 32; i += 1) {
        const item = (
          await client.query<{ id: string }>(
            `insert into app.content_item (brand_id, kind) values ($1, 'article') returning id`,
            [brandId],
          )
        ).rows[0]!.id
        const made = await createVersion(client, w.jobs, {
          brandId,
          contentItemId: item,
          payload: {
            kind: 'article',
            language: 'en',
            title: `Article ${i}`,
            body: [{ type: 'paragraph', text: 'Hi' }],
          },
          createdBy: { kind: 'system' },
        })
        await moveState(client, w.jobs, made.versionId, 'in_checks', { kind: 'system' })
        await moveState(client, w.jobs, made.versionId, 'awaiting_approval', { kind: 'system' })
      }
    })
    const body = (await today(w.owner, brandId)).json
    expect(body.cards).toHaveLength(30)
    expect(body.more).toBe(2)
    expect(body.cards[0]).toMatchObject({ kind: 'article', oneTap: false })
  })

  it('reads the pictures of the cards it returns only, not of every waiting post', async () => {
    const { brandId } = await w.fresh({ team: true })
    await withBrand(w.stack.appPool, brandId, async (client) => {
      for (let i = 0; i < 33; i += 1) {
        const item = (
          await client.query<{ id: string }>(
            `insert into app.content_item (brand_id, kind) values ($1, 'article') returning id`,
            [brandId],
          )
        ).rows[0]!.id
        const made = await createVersion(client, w.jobs, {
          brandId,
          contentItemId: item,
          payload: {
            kind: 'article',
            language: 'en',
            title: `Article ${i}`,
            body: [{ type: 'paragraph', text: 'Hi' }],
          },
          createdBy: { kind: 'system' },
          provenance: { pictureSha256: 'a'.repeat(64), photoId: null },
        })
        await moveState(client, w.jobs, made.versionId, 'in_checks', { kind: 'system' })
        await moveState(client, w.jobs, made.versionId, 'awaiting_approval', { kind: 'system' })
      }
    })
    // Counts the rows that come back from any query that reads the pictures.
    let pictureRows = 0
    const read = await withBrand(w.stack.appPool, brandId, async (client) => {
      const query = client.query.bind(client) as (...args: unknown[]) => Promise<{ rows: unknown[] }>
      ;(client as unknown as { query: unknown }).query = async (...args: unknown[]) => {
        const result = await query(...args)
        if (typeof args[0] === 'string' && args[0].includes('payload_canonical'))
          pictureRows += result.rows.length
        return result
      }
      return readToday(client, { brandId, now: TEST_NOW, seesBriefs: true })
    })
    expect(read.cards).toHaveLength(30)
    expect(read.more).toBe(3)
    expect(pictureRows).toBeLessThanOrEqual(30)
    // Thirty cards with pictures are a small reply: addresses, never picture text or photo bytes.
    const body = JSON.stringify(read)
    expect(body.length).toBeLessThan(40_000)
    expect(body).not.toContain('<svg')
    expect(body).not.toContain('base64')
    expect(
      read.cards.every((c) => /\/content\/[0-9a-f-]+\/versions\/[0-9a-f-]+\/picture$/.test(c.picture ?? '')),
    ).toBe(true)
  })
})
