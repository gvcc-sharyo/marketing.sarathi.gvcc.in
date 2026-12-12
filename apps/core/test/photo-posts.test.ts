import { createHash } from 'node:crypto'
import type { PostVariant } from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeJpeg, makePng, makeTransparentPng } from '../../../packages/shared/test/photo-fixtures.ts'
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
  over: { status?: string; width?: number; pad?: number; cutout?: boolean; alt?: string } = {},
): Promise<{ id: string; base64: string }> {
  // A cut-out is a real RGBA PNG (its own size makes it differ from any other); the rest are JPEGs.
  const side = 300 + Math.floor(Math.random() * 400)
  const bytes = over.cutout
    ? makeTransparentPng(side)
    : makeJpeg(over.width ?? 800 + Math.floor(Math.random() * 400), 600, {
        comment: subject + Math.random() + 'p'.repeat(over.pad ?? 0),
      })
  const made = await w.q(
    `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
     values ($1, $2, $3, $4, $8, $9, $10, $5, 'p', $6, $7, 'uploaded') returning id`,
    [
      brandId,
      over.status ?? 'active',
      bytes,
      bytes.length,
      createHash('sha256').update(bytes).digest('hex'),
      over.alt ?? `A bottle of ${subject}`,
      subject,
      over.cutout ? 'image/png' : 'image/jpeg',
      over.cutout ? side : 800,
      over.cutout ? side : 600,
    ],
  )
  return { id: made[0].id as string, base64: bytes.toString('base64') }
}

// The text of a picture, from the store (a version's provenance holds only its hash).
async function svgOf(brandId: string, provenance: { pictureSha256?: string }): Promise<string> {
  expect(provenance.pictureSha256, 'the version names its picture by hash').toMatch(/^[0-9a-f]{64}$/)
  const rows = await w.q('select svg from app.post_picture where brand_id = $1 and sha256 = $2', [
    brandId,
    provenance.pictureSha256,
  ])
  return rows[0].svg as string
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
    const svg = await svgOf(brandId, post.provenance)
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
    // Every other version of the post is drawn when it is looked at, on the photo of its own product.
    expect(post.provenance.alternatives[0].visual_svg).toBeUndefined()
    expect(post.provenance.alternatives[0]).toMatchObject({
      photoId: photo.id,
      photoSubject: 'Water Marks Remover 1L',
    })
    const drawn = await w.owner.request(
      'GET',
      contentPath(brandId, `/${post.itemId}/versions/${post.versionId}/alternatives/0/picture`),
    )
    expect(drawn.status).toBe(200)
    expect(drawn.text).toContain(`data:image/jpeg;base64,${photo.base64}`)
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
      const drawn = await svgOf(brand, post.provenance)
      expect(drawn).not.toContain('<image')
      expect(drawn).not.toContain(foreign.base64.slice(0, 60))
    }
  })

  it('falls back to the text card with a plain warning when no photo shows the product, and the card says so', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Heavy Duty Degreaser 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    expect(post.provenance.visual).toMatchObject({ photo: false })
    expect(post.provenance.visual.photoWarning).toMatch(/^No photo yet/)
    expect(await svgOf(brandId, post.provenance)).toMatch(/height="1080"/)
    // A warning, not a block: the checks passed and the post waits for approval.
    const today = (await w.owner.request('GET', contentPath(brandId, '/today'))).json
    const card = today.cards.find((c: { itemId: string }) => c.itemId === post.itemId)
    expect(card.check).toEqual({ passed: true, reason: null })
    expect(card.warning).toMatch(/^No photo yet/)
    expect((await approveVia(w, w.owner, { ...post, brandId, factId: water, slotId: '' })).status).toBe(201)
  })

  it('never puts a photo of another pack size on a post, and falls back to the text card with the warning', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Water Marks Remover 5L')
    const post = await makePost(brandId, 0, twoVariants(water))
    expect(post.provenance.visual).toMatchObject({ photo: false })
    expect(post.provenance.visual.photoWarning).toMatch(/^No photo yet/)
    const card = (await w.owner.request('GET', contentPath(brandId, '/today'))).json.cards.find(
      (c: { itemId: string }) => c.itemId === post.itemId,
    )
    expect(card.warning).toMatch(/^No photo yet/)
  })

  it('takes the 1L photo for a 1L post when the library holds 5L and 500ml as well', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Water Marks Remover 5L')
    await addPhoto(brandId, 'Water Marks Remover 500ml')
    const one = await addPhoto(brandId, 'Water Marks Remover 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    expect(post.provenance.visual).toMatchObject({ photo: true, photoId: one.id })
  })

  it('has no warning for a brand whose library holds the photo', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Water Marks Remover 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    const today = (await w.owner.request('GET', contentPath(brandId, '/today'))).json
    expect(today.cards.find((c: { itemId: string }) => c.itemId === post.itemId).warning).toBeNull()
  })
})

describe('a cut-out photo (with transparency) of the product', () => {
  it('is preferred to the plain photo of the same product, drawn whole on the background, with its own alt', async () => {
    const { brandId, water } = await brandWithPlan()
    const plain = await addPhoto(brandId, 'Water Marks Remover 1L', { alt: 'A bottle on a white background' })
    const cut = await addPhoto(brandId, 'Water Marks Remover 1L', {
      cutout: true,
      alt: 'A one litre bottle of Water Marks Remover, cut out',
    })
    // Even when the writer names the plain photo, the cut-out of the same product is the one used.
    const post = await makePost(brandId, 0, twoVariants(water, { photoId: plain.id }))
    expect(post.provenance.visual).toMatchObject({ photo: true, photoId: cut.id, photoHow: 'subject' })
    const svg = await svgOf(brandId, post.provenance)
    expect(svg).toContain(`href="data:image/png;base64,${cut.base64}"`)
    expect(svg).not.toContain(plain.base64)
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"')
    expect(svg).toContain('filter="url(#lift)"')
    expect(svg).not.toContain('slice')
    // The asset's alt text is the chosen photo's own words, nothing written into the code.
    expect(post.payload.assets[0].alt).toBe('A one litre bottle of Water Marks Remover, cut out')
    expect(JSON.stringify(post.payload)).not.toContain('white background')
    // The other variant's picture is drawn on the same cut-out when someone looks at it.
    const drawn = await w.owner.request(
      'GET',
      contentPath(brandId, `/${post.itemId}/versions/${post.versionId}/alternatives/0/picture`),
    )
    expect(drawn.status).toBe(200)
    expect(drawn.text).toContain(`data:image/png;base64,${cut.base64}`)
    expect(drawn.text).toContain('filter="url(#lift)"')
  })

  it('leaves a post on a plain photo exactly as it was, and takes the alt of that photo', async () => {
    const { brandId, water } = await brandWithPlan()
    const plain = await addPhoto(brandId, 'Water Marks Remover 1L', { alt: 'A bottle on a white background' })
    const post = await makePost(brandId, 0, twoVariants(water))
    const svg = await svgOf(brandId, post.provenance)
    expect(svg).toContain(`href="data:image/jpeg;base64,${plain.base64}"`)
    expect(svg).toContain('slice')
    expect(svg).not.toContain('filter=')
    expect(post.payload.assets[0].alt).toBe('A bottle on a white background')
  })

  it('never lets a cut-out of another product take the place of the product the post is about', async () => {
    const { brandId, water } = await brandWithPlan()
    const plain = await addPhoto(brandId, 'Water Marks Remover 1L')
    await addPhoto(brandId, 'Heavy Duty Degreaser 1L', { cutout: true })
    const post = await makePost(brandId, 0, twoVariants(water))
    expect(post.provenance.visual.photoId).toBe(plain.id)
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
    const newerSvg = await svgOf(brandId, newer.provenance)
    expect(newerSvg).toContain(`data:image/jpeg;base64,${other.base64}`)
    expect(newer.provenance.visual).toMatchObject({
      photo: true,
      photoId: other.id,
      photoHow: 'owner',
      headline: 'Marks gone',
    })
    expect(newer.provenance.visual.photoWarning).toBeUndefined()
    expect(newer.provenance.edited).toMatchObject({ fromVersionId: post.versionId, what: 'photo' })
    expect(payload.assets[0].sha256).toBe('sha256:' + createHash('sha256').update(newerSvg).digest('hex'))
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
    expect(await svgOf(brandId, newer.provenance)).toMatch(/height="1350"/)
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
    expect(await svgOf(brandId, row.provenance)).toContain(photo.base64)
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

describe('a picture is stored once and served by address', () => {
  const hashOf = async (versionId: string) =>
    (await w.q('select hash from app.content_version where id = $1', [versionId]))[0].hash as string
  const sizeOf = async (versionId: string) =>
    (await w.q('select length(provenance::text) as n from app.content_version where id = $1', [versionId]))[0]
      .n as number

  it('keeps every version small across an edit, a replaced photo and an undo, with one stored copy per picture', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Water Marks Remover 1L', { pad: 60_000 })
    const other = await addPhoto(brandId, 'Heavy Duty Degreaser 1L', { pad: 60_000 })
    const post = await makePost(brandId, 0, twoVariants(water))
    const bytes = (
      await w.q('select length(svg) as n from app.post_picture where brand_id = $1', [brandId])
    )[0].n
    expect(bytes).toBeGreaterThan(80_000)
    const sizes = [await sizeOf(post.versionId)]
    const edited = await editVia(w.owner, post, {
      caption: 'Marks off, glass clear.',
      hashtags: [],
      callToAction: 'Book a fitting',
    })
    expect(edited.status, JSON.stringify(edited.json)).toBe(201)
    sizes.push(await sizeOf(edited.json.versionId))
    const edited2 = await editVia(w.owner, post, {
      caption: 'Marks off, glass clear again.',
      hashtags: [],
      callToAction: 'Book a fitting',
    })
    sizes.push(await sizeOf(edited2.json.versionId))
    const replaced = await w.approver.request('POST', contentPath(brandId, `/${post.itemId}/post-photo`), {
      body: {
        versionId: edited2.json.versionId,
        hash: await hashOf(edited2.json.versionId),
        photoId: other.id,
      },
    })
    expect(replaced.status, JSON.stringify(replaced.json)).toBe(201)
    sizes.push(await sizeOf(replaced.json.versionId))
    const approved = await w.owner.request(
      'POST',
      contentPath(brandId, `/${post.itemId}/versions/${replaced.json.versionId}/approve`),
      { body: { hash: await hashOf(replaced.json.versionId), hash_scheme: 'cv1' } },
    )
    expect(approved.status, JSON.stringify(approved.json)).toBe(201)
    const undone = await w.owner.request(
      'POST',
      contentPath(brandId, `/${post.itemId}/versions/${replaced.json.versionId}/undo`),
      { body: {} },
    )
    expect(undone.status, JSON.stringify(undone.json)).toBe(201)
    sizes.push(await sizeOf(undone.json.versionId))
    // No version's provenance holds a picture, a photo, or anything near the size of one.
    for (const n of sizes) expect(n).toBeLessThan(6_000)
    // Equal pictures are one row: the first edit changes only words, so its picture is the same text.
    const stored = await w.q('select count(*)::int as n from app.post_picture where brand_id = $1', [brandId])
    expect(stored[0].n).toBeLessThanOrEqual(3)
  })

  it('serves the picture with headers that keep it inert, privately, to people who may read the post', async () => {
    const { brandId, water } = await brandWithPlan()
    const photo = await addPhoto(brandId, 'Water Marks Remover 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    const url = contentPath(brandId, `/${post.itemId}/versions/${post.versionId}/picture`)
    const reply = await w.owner.request('GET', url)
    expect(reply.status).toBe(200)
    expect(reply.headers.get('content-type')).toMatch(/^image\/svg\+xml/)
    expect(reply.headers.get('x-content-type-options')).toBe('nosniff')
    expect(reply.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(reply.headers.get('cache-control')).toMatch(/private/)
    expect(reply.text).toContain(`data:image/jpeg;base64,${photo.base64}`)
    const alt = await w.owner.request(
      'GET',
      contentPath(brandId, `/${post.itemId}/versions/${post.versionId}/alternatives/0/picture`),
    )
    expect(alt.status).toBe(200)
    expect(alt.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    // The item page names the picture by flag, never by text.
    const item = (await w.owner.request('GET', contentPath(brandId, `/${post.itemId}`))).json
    expect(JSON.stringify(item)).not.toContain('<svg')
    expect(JSON.stringify(item)).not.toContain(photo.base64.slice(0, 80))
    expect(item.versions[0].provenance.picture).toBe(true)
    expect(item.versions[0].provenance.alternatives[0].picture).toBe(true)
    // An unknown version, an alternative that does not exist, and a signed-out caller get nothing.
    const missing = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b'
    expect(
      (await w.owner.request('GET', contentPath(brandId, `/${post.itemId}/versions/${missing}/picture`)))
        .status,
    ).toBe(404)
    expect(
      (
        await w.owner.request(
          'GET',
          contentPath(brandId, `/${post.itemId}/versions/${post.versionId}/alternatives/7/picture`),
        )
      ).status,
    ).toBe(404)
  })

  it('never serves the picture of one brand through another brand', async () => {
    const { brandId, water } = await brandWithPlan()
    await addPhoto(brandId, 'Water Marks Remover 1L')
    const post = await makePost(brandId, 0, twoVariants(water))
    const other = await brandWithPlan()
    const across = await w.owner.request(
      'GET',
      contentPath(other.brandId, `/${post.itemId}/versions/${post.versionId}/picture`),
    )
    expect(across.status).toBe(404)
    expect(across.text).not.toContain('<svg')
  })
})

describe('deleting a photo that was taken out of use', () => {
  it('is refused while any version of a post was made with it, and allowed once none was', async () => {
    const { brandId, water } = await brandWithPlan()
    const used = await addPhoto(brandId, 'Water Marks Remover 1L')
    const spare = await addPhoto(brandId, 'Heavy Duty Degreaser 1L')
    await makePost(brandId, 0, twoVariants(water))
    const url = (id: string) => `/api/v1/brands/${brandId}/photos/${id}`
    // An active photo cannot be deleted at all.
    expect((await w.owner.request('DELETE', url(spare.id))).status).toBe(409)
    for (const id of [used.id, spare.id])
      expect((await w.owner.request('POST', `${url(id)}/retire`, { body: {} })).status).toBe(200)
    const refused = await w.owner.request('DELETE', url(used.id))
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('photo_in_use')
    expect((await w.owner.request('DELETE', url(spare.id))).status).toBe(200)
    expect((await w.q('select 1 from app.brand_photo where id = $1', [spare.id])).length).toBe(0)
    expect((await w.q('select 1 from app.brand_photo where id = $1', [used.id])).length).toBe(1)
    const audit = await w.q(`select action from audit.log where brand_id = $1 and action = 'photo.deleted'`, [
      brandId,
    ])
    expect(audit).toHaveLength(1)
  })
})
