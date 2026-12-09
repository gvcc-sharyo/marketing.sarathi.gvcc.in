import { createHash } from 'node:crypto'
import type { PostVariant } from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeJpeg, makePng } from '../../../packages/shared/test/photo-fixtures.ts'
import { planWeekFor } from '../src/content/plan.ts'
import {
  COPYWRITER,
  DIRECTOR,
  reviewed,
  variant,
  WEEK,
  written,
  contentWorld,
  type ContentWorld,
} from './content-support.ts'
import { approveVia, contentPath, editVia } from './post-support.ts'
import { viewerOf } from './post-support.ts'

// Photo posts: the picture of a post is the brand's own photo of the product it is about, chosen by code (the model
// may suggest an id), or the text card with a plain warning when the library has no photo of that product.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('photo-posts')
}, 120_000)
afterAll(async () => w?.stack.close())

const WATER = 'Water Marks Remover 1L removes hard water marks from glass and chrome.'
const DEGREASER = 'Heavy Duty Degreaser 1L cuts grease on engines and floors.'

async function addPhoto(
  brandId: string,
  subject: string,
  over: { status?: string; width?: number } = {},
): Promise<{ id: string; base64: string }> {
  const bytes = makeJpeg(over.width ?? 800 + Math.floor(Math.random() * 400), 600, {
    comment: subject + Math.random(),
  })
  const made = await w.q(
    `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
     values ($1, $2, $3, $4, 'image/jpeg', 800, 600, $5, 'p', $6, $7, 'uploaded') returning id`,
    [
      brandId,
      over.status ?? 'active',
      bytes,
      bytes.length,
      createHash('sha256').update(bytes).digest('hex'),
      `A bottle of ${subject}`,
      subject,
    ],
  )
  return { id: made.rows ? made.rows[0].id : made[0].id, base64: bytes.toString('base64') }
}

async function brandWithPlan() {
  const { brandId, factId } = await w.approvedBrief({ team: true })
  const water = await w.addFact(brandId, WATER)
  const degreaser = await w.addFact(brandId, DEGREASER)
  await planWeekFor(w.stack.appPool, w.jobs, {
    brandId,
    weekStart: WEEK,
    actor: { kind: 'user', userId: w.ownerId },
  })
  return { brandId, factId, water, degreaser }
}

async function makePost(brandId: string, nth: number, variants: PostVariant[]) {
  const slot = (await w.slots(brandId))[nth]!
  await w.reply(slot.job_id!, COPYWRITER, written(...variants))
  await w.reply((await w.slots(brandId))[nth]!.job_id!, DIRECTOR, reviewed(variants.length, 0))
  const done = (await w.slots(brandId))[nth]!
  expect(done.state).toBe('awaiting_approval')
  const row = (
    await w.q(
      `select i.id as item_id, v.id as version_id, v.hash, v.provenance, v.payload_canonical from app.content_item i
         join app.content_version v on v.id = i.current_version_id where i.id = $1`,
      [done.content_item_id],
    )
  )[0]
  return {
    brandId,
    itemId: row.item_id as string,
    versionId: row.version_id as string,
    hash: row.hash as string,
    provenance: row.provenance,
    payload: JSON.parse(row.payload_canonical),
  }
}
const twoVariants = (fact: string, over: Partial<PostVariant> = {}) => [
  variant([fact], {
    caption: 'Hard water marks wipe away in one go.',
    visual: { headline: 'Marks gone', subline: 'One wipe' },
    ...over,
  }),
  variant([fact], {
    caption: 'Glass and chrome, clear again.',
    visual: { headline: 'Clear glass', subline: null },
  }),
]

describe('the copywriter is told which photos exist', () => {
  it('sends ids, products and descriptions only, never bytes', async () => {
    const { brandId } = await brandWithPlan()
    const photo = await addPhoto(brandId, 'Water Marks Remover 1L')
    await addPhoto(brandId, 'Old one', { status: 'retired' })
    await addPhoto(brandId, 'Waiting one', { status: 'candidate' })
    // Plan again is not needed: start the writer for the second slot afresh by re-reading the input of a new job.
    const { startCopywriterWithin } = await import('../src/content/plan.ts')
    const { withBrand } = await import('@mkt/db')
    const slot = (await w.slots(brandId))[1]!
    await w.q(`update app.content_plan_slot set state = 'planned', job_id = null where id = $1`, [slot.id])
    await withBrand(w.stack.appPool, brandId, (client) =>
      startCopywriterWithin(client, w.jobs, {
        brandId,
        slot: { id: slot.id, channel: slot.channel, day: slot.day, theme: slot.theme, topic: slot.topic },
        actor: { kind: 'system' },
        change: null,
      }),
    )
    const jobs = await w.jobsOf(brandId, COPYWRITER)
    const input = jobs[jobs.length - 1]!.input as { photos: { id: string; subject: string; alt: string }[] }
    expect(input.photos).toEqual([
      { id: photo.id, subject: 'Water Marks Remover 1L', alt: 'A bottle of Water Marks Remover 1L' },
    ])
    expect(JSON.stringify(input)).not.toContain(photo.base64.slice(0, 40))
  })
})

describe('the picture of a post', () => {
  it('is the brand photo of the product the post is about, cropped to 4:5 on Instagram, and says so', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Heavy Duty Degreaser 1L')
    const photo = await addPhoto(brandId, 'Water Marks Remover 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    const svg = post.provenance.visual_svg as string
    expect(svg).toContain(`href="data:image/jpeg;base64,${photo.base64}"`)
    expect(svg).toMatch(/^<svg [^>]*width="1080" height="1350"/)
    expect(post.provenance.visual).toMatchObject({
      photo: true,
      photoId: photo.id,
      photoHow: 'subject',
      photoSubject: 'Water Marks Remover 1L',
      aspect: 'portrait',
      headline: 'Marks gone',
    })
    expect(post.provenance.visual.photoWarning).toBeUndefined()
    // The payload names the picture that was made, by its hash.
    const sha = createHash('sha256').update(svg).digest('hex')
    expect(post.payload.assets[0].sha256).toBe('sha256:' + sha)
    // Every other version of the post has its own picture on the photo of its own product.
    expect(post.provenance.alternatives[0].visual_svg).toContain(`data:image/jpeg;base64,${photo.base64}`)
  })

  it('takes the photo the writer names when its product is the one the post is about', async () => {
    const { brandId, water, degreaser } = await brandWithPlan()
    const small = await addPhoto(brandId, 'Water Marks')
    const full = await addPhoto(brandId, 'Water Marks Remover 1L')
    const post = await makePost(brandId, 0, twoVariants(water, { photoId: small.id }))
    expect(post.provenance.visual).toMatchObject({ photoId: small.id, photoHow: 'model' })
    expect(post.provenance.visual.photoId).not.toBe(full.id)
    void degreaser
  })

  it('never uses a photo of another product, another brand, a retired photo or an id that does not exist', async () => {
    const { brandId, water } = await brandWithPlan()
    const other = await brandWithPlan()
    const wrongProduct = await addPhoto(brandId, 'Heavy Duty Degreaser 1L')
    const foreign = await addPhoto(other.brandId, 'Water Marks Remover 1L')
    const retired = await addPhoto(brandId, 'Water Marks Remover 1L', { status: 'retired' })
    const ghost = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b'
    const third = await brandWithPlan()
    const attempts: [string, string, number][] = [
      [brandId, wrongProduct.id, 0],
      [brandId, foreign.id, 1],
      [brandId, retired.id, 2],
      [third.brandId, ghost, 0],
    ]
    for (const [brand, photoId, nth] of attempts) {
      const post = await makePost(
        brand,
        nth,
        twoVariants(brand === brandId ? water : third.water, { photoId }),
      )
      expect(post.provenance.visual.photo, photoId).toBe(false)
      expect(post.provenance.visual_svg).not.toContain('<image')
      expect(post.provenance.visual_svg).not.toContain(foreign.base64.slice(0, 60))
    }
  })

  it('falls back to the text card with a plain warning when no photo shows the product, and the card says so', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Heavy Duty Degreaser 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    expect(post.provenance.visual).toMatchObject({ photo: false })
    expect(post.provenance.visual.photoWarning).toMatch(/^No photo yet/)
    expect(post.provenance.visual_svg).toMatch(/height="1080"/)
    // A warning, not a block: the checks passed and the post waits for approval.
    const today = (await w.owner.request('GET', contentPath(brandId, '/today'))).json
    const card = today.cards.find((c: { itemId: string }) => c.itemId === post.itemId)
    expect(card.check).toEqual({ passed: true, reason: null })
    expect(card.warning).toMatch(/^No photo yet/)
    expect((await approveVia(w, w.owner, { ...post, brandId, factId: water, slotId: '' })).status).toBe(201)
  })

  it('has no warning for a brand whose library holds the photo', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Water Marks Remover 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    const today = (await w.owner.request('GET', contentPath(brandId, '/today'))).json
    expect(today.cards.find((c: { itemId: string }) => c.itemId === post.itemId).warning).toBeNull()
  })
})

describe('replacing the photo of a post', () => {
  const replace = (
    client: ContentWorld['owner'],
    post: { brandId: string; itemId: string },
    body: Record<string, unknown>,
  ) => client.request('POST', contentPath(post.brandId, `/${post.itemId}/post-photo`), { body })

  it('makes a new version with a new hash and the same words, and approval is of the new hash only', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Water Marks Remover 1L')
    const other = await addPhoto(brandId, 'Heavy Duty Degreaser 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    const done = await replace(w.approver, post, {
      versionId: post.versionId,
      hash: post.hash,
      photoId: other.id,
    })
    expect(done.status, JSON.stringify(done.json)).toBe(201)
    expect(done.json).toMatchObject({ number: 2, state: 'awaiting_approval', failed: [] })
    const [newer] = await w.q(
      `select hash, provenance, payload_canonical from app.content_version where id = $1`,
      [done.json.versionId],
    )
    expect(newer.hash).not.toBe(post.hash)
    const payload = JSON.parse(newer.payload_canonical)
    for (const key of ['caption', 'hashtags', 'call_to_action', 'title', 'body', 'fact_refs'])
      expect(payload[key], key).toEqual(post.payload[key])
    expect(newer.provenance.visual_svg).toContain(`data:image/jpeg;base64,${other.base64}`)
    expect(newer.provenance.visual).toMatchObject({
      photo: true,
      photoId: other.id,
      photoHow: 'owner',
      headline: 'Marks gone',
    })
    expect(newer.provenance.visual.photoWarning).toBeUndefined()
    expect(newer.provenance.edited).toMatchObject({ fromVersionId: post.versionId, what: 'photo' })
    expect(payload.assets[0].sha256).toBe(
      'sha256:' + createHash('sha256').update(newer.provenance.visual_svg).digest('hex'),
    )
    // The old version is superseded: its hash can no longer be approved, the new one can.
    expect((await approveVia(w, w.owner, { ...post, factId: water, slotId: '' })).status).toBe(409)
    const approve = await w.owner.request(
      'POST',
      contentPath(brandId, `/${post.itemId}/versions/${done.json.versionId}/approve`),
      {
        body: { hash: newer.hash, hash_scheme: 'cv1' },
      },
    )
    expect(approve.status, JSON.stringify(approve.json)).toBe(201)
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'content.post_photo_replaced'`,
      [brandId],
    )
    expect(audit).toHaveLength(1)
    expect(audit[0].detail).toMatchObject({ photoId: other.id, fromVersionId: post.versionId })
  })

  it('puts a photo on a text card, and the warning goes', async () => {
    const { brandId, water } = await brandWithPlan()
    const post = await makePost(brandId, 0, twoVariants(water))
    expect(post.provenance.visual.photoWarning).toBeDefined()
    const photo = await addPhoto(brandId, 'Anything')
    const done = await replace(w.owner, post, {
      versionId: post.versionId,
      hash: post.hash,
      photoId: photo.id,
    })
    expect(done.status).toBe(201)
    const [newer] = await w.q('select provenance from app.content_version where id = $1', [
      done.json.versionId,
    ])
    expect(newer.provenance.visual).toMatchObject({ photo: true, photoId: photo.id })
    expect(newer.provenance.visual.photoWarning).toBeUndefined()
    expect(newer.provenance.visual_svg).toMatch(/height="1350"/)
  })

  it('keeps a later edit of the words on the same photo', async () => {
    const { brandId, water } = await brandWithPlan()
    const photo = await addPhoto(brandId, 'Water Marks Remover 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    const edited = await editVia(w.owner, post, {
      caption: 'Marks off, glass clear.',
      hashtags: [],
      callToAction: 'Book a fitting',
    })
    expect(edited.status, JSON.stringify(edited.json)).toBe(201)
    const [row] = await w.q('select provenance from app.content_version where id = $1', [
      edited.json.versionId,
    ])
    expect(row.provenance.visual_svg).toContain(photo.base64)
    expect(row.provenance.visual).toMatchObject({ photo: true, photoId: photo.id })
  })

  it('refuses a photo that is not in force in this brand, a stale hash, a decided post and the wrong people', async () => {
    const { brandId, water } = await brandWithPlan()
    const other = await brandWithPlan()
    const mine = await addPhoto(brandId, 'Water Marks Remover 1L')
    const retired = await addPhoto(brandId, 'Retired', { status: 'retired' })
    const waiting = await addPhoto(brandId, 'Waiting', { status: 'candidate' })
    const foreign = await addPhoto(other.brandId, 'Foreign')
    const post = await makePost(brandId, 0, twoVariants(water))
    for (const id of [retired.id, waiting.id, foreign.id, '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b']) {
      const r = await replace(w.owner, post, { versionId: post.versionId, hash: post.hash, photoId: id })
      expect(r.status, id).toBe(409)
      expect(r.json.error.code).toBe('photo_not_available')
    }
    expect(
      (await replace(w.owner, post, { versionId: post.versionId, hash: 'sha256:wrong', photoId: mine.id }))
        .json.error.code,
    ).toBe('stale_hash')
    const viewer = await viewerOf(w, brandId, 'photo-replace')
    expect(
      (await replace(viewer, post, { versionId: post.versionId, hash: post.hash, photoId: mine.id })).status,
    ).toBe(403)
    expect(
      (
        await replace(w.owner, post, {
          versionId: post.versionId,
          hash: post.hash,
          photoId: mine.id,
          extra: 1,
        })
      ).status,
    ).toBe(400)
    // Nothing was made by any refusal.
    expect(
      await w.q('select 1 from app.content_version where content_item_id = $1', [post.itemId]),
    ).toHaveLength(1)
    expect((await approveVia(w, w.owner, { ...post, factId: water, slotId: '' })).status).toBe(201)
    const late = await replace(w.owner, post, {
      versionId: post.versionId,
      hash: post.hash,
      photoId: mine.id,
    })
    expect(late.status).toBe(409)
  })
})

void makePng
