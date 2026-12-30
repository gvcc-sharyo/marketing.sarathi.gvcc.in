import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PHOTO_PRICE_INR } from '../src/estimates/prices.ts'
import { floorPriceInr, PHOTO_COST_INR } from '../src/payments/margin.ts'
import { renderPostMedia } from '../src/publishing/media.ts'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

// "A photo made with AI": a yes puts the request in line, the worker (which holds the key) claims it, gets a photo and
// hands it back, and only then is the post made and the price charged. The headline is drawn by the platform, and the
// picture is marked AI-generated, on its face and inside the file.

const PASSWORD = 'correct horse battery'
let stack: Stack
let admin: TestClient
let adminId: string
let jpeg: Buffer
let n = 0
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const url = (b: string, tail = '') => `/api/v1/brands/${b}${tail}`

const PICTURE = {
  kind: 'picture_post',
  found: ['Gift boxes sell well before Sankranti.'],
  angle: 'Homemade taste.',
  title: 'Gift box picture',
  picture: 'A gift box open on a table with laddoos.',
  headline: 'Sankranti, made at home',
  caption: 'Order your gift box today.',
  hashtags: ['#MakarSankranti'],
  sources: [],
  searches: 1,
}

const worker = (path: string, init: { body?: unknown; raw?: Buffer; brand?: string; secret?: string } = {}) =>
  fetch(`${stack.server.url}/api/v1/worker${path}`, {
    method: 'POST',
    headers: {
      authorization: `Worker ${init.secret ?? 'worker-secret-'.padEnd(48, 'w')}`,
      'content-type': init.raw ? 'application/octet-stream' : 'application/json',
      ...(init.brand ? { 'x-brand-id': init.brand } : {}),
    },
    body: (init.raw as unknown as BodyInit | undefined) ?? JSON.stringify(init.body ?? {}),
  })
const claim = async () =>
  (await (await worker('/ai-pictures/claim')).json()) as {
    picture: null | { id: string; brandId: string; prompt: string; aspect: string }
  }

// A business with AI content, and a picture post idea whose "photo made with AI" has had its yes.
async function approved(): Promise<{ brandId: string; ideaId: string; estimateId: string }> {
  // Earlier requests are cleared, so a claim in one test takes that test's own request.
  await q(`update app.estimate set make_error = 'cleared by the test' where state = 'approved'`)
  const brandId = await addBrand(stack, `photo-${(n += 1)}`)
  await q(`update app.brand set status = 'active', self_serve = true where id = $1`, [brandId])
  const selection = {
    services: ['seo'],
    platforms: [{ key: 'meta', organic: true, paid: false }],
    content: 'ai',
    aiCapInr: 1000,
    aiTools: ['canva'],
  }
  await q(
    `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
       total_inr_micros, provider, provider_order_id, created_by, paid_at)
     values ($1, 'paid', $2::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', $3, $4, now())`,
    [brandId, JSON.stringify(selection), `seed_${brandId}`, adminId],
  )
  await q(
    `insert into app.checkout_order_line (brand_id, order_id, service_key, label, amount_inr_micros)
       select brand_id, id, 'content', 'AI content credit', 100000000000 from app.checkout_order where provider_order_id = $1`,
    [`seed_${brandId}`],
  )
  await q(`insert into app.membership (brand_id, user_id, role) values ($1, $2, 'brand_admin')`, [
    brandId,
    adminId,
  ])
  const ideaId = (
    await q(
      `insert into app.idea (brand_id, kind, request, source, state, result, finished_at)
       values ($1, 'picture_post', 'A Sankranti offer', 'customer', 'ready', $2::jsonb, now()) returning id`,
      [brandId, JSON.stringify(PICTURE)],
    )
  )[0].id as string
  const asked = await admin.request('POST', url(brandId, `/ideas/${ideaId}/make`), {
    body: { method: 'photo' },
  })
  expect(asked.status, JSON.stringify(asked.json)).toBe(201)
  const estimateId = asked.json.estimateId as string
  const yes = await admin.request('POST', url(brandId, `/estimates/${estimateId}/approve`))
  expect(yes.json).toMatchObject({ state: 'approved', method: 'photo', contentItemId: null, makeError: null })
  return { brandId, ideaId, estimateId }
}
const estimate = async (id: string) =>
  (await q('select state, make_error, photo_tries, content_item_id from app.estimate where id = $1', [id]))[0]
const charges = async (brandId: string) =>
  await q('select amount_inr_micros::text as m, source from app.spend_entry where brand_id = $1', [brandId])

beforeAll(async () => {
  stack = await createStack({ withQueue: true, realAudit: true, aiPhotos: true })
  adminId = await addUser(stack, { email: 'owner@photo.test', password: PASSWORD, platformOwner: true })
  admin = (await enrolledClient(stack, 'owner@photo.test', PASSWORD)).client
  jpeg = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#7a8a9a' } })
    .jpeg()
    .toBuffer()
}, 120_000)
afterAll(async () => stack?.close())

describe('a photo made with AI', () => {
  it('is offered for a picture post at the price of a picture, which keeps the margin', async () => {
    const { brandId, ideaId } = await approved()
    const read = await admin.request('GET', url(brandId, `/ideas/${ideaId}`))
    const offered = read.json.make.map((o: { method: string; priceInr: number | null }) => [
      o.method,
      o.priceInr,
    ])
    // The drawn card is not offered beside it, nor taken if asked for by name.
    expect(offered).toEqual([
      ['photo', 10],
      ['film', null],
    ])
    const drawn = await admin.request('POST', url(brandId, `/ideas/${ideaId}/make`), {
      body: { method: 'canva' },
    })
    expect(drawn.status).toBeGreaterThanOrEqual(400)
    expect(PHOTO_PRICE_INR).toBeGreaterThanOrEqual(floorPriceInr(PHOTO_COST_INR))
  })

  it('makes nothing and charges nothing at the yes; the worker is asked for a photo with no words in it', async () => {
    const { brandId, estimateId } = await approved()
    expect(await charges(brandId)).toEqual([])
    const { picture } = await claim()
    expect(picture).toMatchObject({ id: estimateId, brandId, aspect: '4:3' })
    expect(picture!.prompt).toContain(PICTURE.picture)
    expect(picture!.prompt).toMatch(/no text/i)
    // Only the scene goes to the provider: not the headline, the caption or the business's name.
    expect(picture!.prompt).not.toContain(PICTURE.headline)
    expect(picture!.prompt).not.toContain(PICTURE.caption)
    // Taken: not handed out again while it is being made.
    expect((await claim()).picture).toBeNull()
  })

  it('becomes a post with the headline on it, marked AI-generated, waiting for a yes and charged once', async () => {
    const { brandId, estimateId } = await approved()
    await claim()
    const given = await worker(`/ai-pictures/${estimateId}/image`, { raw: jpeg, brand: brandId })
    expect(given.status, await given.clone().text()).toBe(200)

    expect(await estimate(estimateId)).toMatchObject({ state: 'made', make_error: null })
    expect(await charges(brandId)).toEqual([{ m: '10000000', source: 'platform' }])
    const [picture] = await q('select svg from app.post_picture where brand_id = $1', [brandId])
    expect(picture.svg).toContain('data:image/jpeg;base64,')
    expect(picture.svg).toContain('AI-generated')
    expect(picture.svg).toContain('Sankranti')
    const [version] = await q(
      `select v.provenance, s.state::text as state from app.content_version v
         join app.content_version_state s on s.brand_id = v.brand_id and s.content_version_id = v.id
        where v.brand_id = $1`,
      [brandId],
    )
    expect(version.state).toBe('awaiting_approval')
    expect(version.provenance.visual).toMatchObject({ photo: true, aiPhoto: true })
    expect(version.provenance.visual.photoWarning).toBeUndefined()

    // The downloaded file says so too, for whatever reads it.
    const media = await renderPostMedia(picture.svg)
    const { xmp } = await sharp(media.bytes).metadata()
    expect(xmp?.toString()).toContain('digitalsourcetype/compositeWithTrainedAlgorithmicMedia')

    // Handed over twice (a lost reply): no second post, no second charge.
    expect((await worker(`/ai-pictures/${estimateId}/image`, { raw: jpeg, brand: brandId })).status).toBe(200)
    expect(await charges(brandId)).toHaveLength(1)
    expect(await q('select id from app.content_item where brand_id = $1', [brandId])).toHaveLength(1)
  })

  it('stops being marked AI-made when the owner swaps in a photo of their own', async () => {
    const { brandId, estimateId } = await approved()
    await claim()
    await worker(`/ai-pictures/${estimateId}/image`, { raw: jpeg, brand: brandId })
    const own = await sharp({ create: { width: 900, height: 900, channels: 3, background: '#334455' } })
      .jpeg()
      .toBuffer()
    const [photo] = await q(
      `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
       values ($1, 'active', $2, $3, 'image/jpeg', 900, 900, $4, 'p', 'Our gift box', 'Gift box', 'uploaded') returning id`,
      [brandId, own, own.length, createHash('sha256').update(own).digest('hex')],
    )
    const [version] = await q(
      `select i.id as item, v.id, v.hash from app.content_item i
         join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
        where i.brand_id = $1`,
      [brandId],
    )
    const swapped = await admin.request('POST', url(brandId, `/content/${version.item}/post-photo`), {
      body: { versionId: version.id, hash: version.hash, photoId: photo.id },
    })
    expect(swapped.status, JSON.stringify(swapped.json)).toBe(201)
    const [now] = await q(
      `select v.provenance from app.content_item i
         join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
        where i.brand_id = $1`,
      [brandId],
    )
    expect(now.provenance.visual).toMatchObject({ photo: true, photoId: photo.id })
    expect(now.provenance.visual.aiPhoto).toBeUndefined()
    const [picture] = await q('select svg from app.post_picture where brand_id = $1 and sha256 = $2', [
      brandId,
      now.provenance.pictureSha256,
    ])
    expect(picture.svg).not.toContain('AI-generated')
  })

  it('says to top up when the credit ran out between the yes and the photo arriving', async () => {
    const { brandId, estimateId } = await approved()
    await claim()
    await q(`delete from app.checkout_order_line where brand_id = $1 and service_key = 'content'`, [brandId])
    await worker(`/ai-pictures/${estimateId}/image`, { raw: jpeg, brand: brandId })
    expect((await estimate(estimateId)).make_error).toContain('Top up on Spending')
    expect(await charges(brandId)).toEqual([])
  })

  it('keeps the yes and says why when no photo came, and Try again puts it back in line, three times at most', async () => {
    const { brandId, estimateId } = await approved()
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect((await claim()).picture?.id).toBe(estimateId)
      const failed = await worker(`/ai-pictures/${estimateId}/failed`, {
        body: { brandId, why: 'no_picture' },
      })
      expect(failed.status).toBe(200)
      // After the last try the words stop offering another.
      expect((await estimate(estimateId)).make_error).toContain(
        attempt < 3 ? 'No photo could be made' : 'tried three times',
      )
      // The other way on offer beside an AI photo is the customer's own.
      expect((await estimate(estimateId)).make_error).toContain('your own photo')
      if (attempt < 3) {
        const again = await admin.request('POST', url(brandId, `/estimates/${estimateId}/make`))
        expect(again.json).toMatchObject({ state: 'approved', makeError: null })
      }
    }
    const refused = await admin.request('POST', url(brandId, `/estimates/${estimateId}/make`))
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('too_many_tries')
    expect(await charges(brandId)).toEqual([])
  })

  it('does not make, or charge for, a photo that has waited over an hour; Try again puts it back', async () => {
    const { brandId, estimateId } = await approved()
    await q(`update app.estimate set decided_at = now() - interval '2 hours' where id = $1`, [estimateId])
    expect((await claim()).picture).toBeNull()
    expect(await estimate(estimateId)).toMatchObject({ photo_tries: 0 })
    expect((await estimate(estimateId)).make_error).toBeTruthy()
    await admin.request('POST', url(brandId, `/estimates/${estimateId}/make`))
    expect((await claim()).picture?.id).toBe(estimateId)
    expect(await charges(brandId)).toEqual([])
  })

  it('loses the AI mark when the owner puts their own picture on it and then takes the platform one', async () => {
    const { brandId, estimateId } = await approved()
    await claim()
    await worker(`/ai-pictures/${estimateId}/image`, { raw: jpeg, brand: brandId })
    const current = async () =>
      (
        await q(
          `select i.id as item, v.id, v.hash, v.provenance from app.content_item i
             join app.content_version v on v.brand_id = i.brand_id and v.id = i.current_version_id
            where i.brand_id = $1`,
          [brandId],
        )
      )[0]
    const own = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#553311' } })
      .png()
      .toBuffer()
    const uploaded = await admin.request('POST', url(brandId, '/photos'), {
      raw: own,
      headers: {
        'content-type': 'image/png',
        'x-file-name': 'own.png',
        'x-photo-kind': 'finished',
        'x-photo-alt': encodeURIComponent('Our own offer card'),
      },
    })
    expect(uploaded.status, JSON.stringify(uploaded.json)).toBe(201)
    let version = await current()
    const used = await admin.request('POST', url(brandId, `/content/${version.item}/post-finished-picture`), {
      body: { versionId: version.id, hash: version.hash, photoId: uploaded.json.photo.id },
    })
    expect(used.status, JSON.stringify(used.json)).toBe(201)
    version = await current()
    expect(version.provenance.visual.aiPhoto).toBeUndefined()
    const back = await admin.request('POST', url(brandId, `/content/${version.item}/post-platform-picture`), {
      body: { versionId: version.id, hash: version.hash },
    })
    expect(back.status, JSON.stringify(back.json)).toBe(201)
    expect((await current()).provenance.visual.aiPhoto).toBeUndefined()
  })

  it('gives up on a request whose worker went away three times', async () => {
    const { estimateId } = await approved()
    await q(
      `update app.estimate set photo_tries = 3, photo_claimed_at = now() - interval '1 hour' where id = $1`,
      [estimateId],
    )
    expect((await claim()).picture).toBeNull()
    expect((await estimate(estimateId)).make_error).toBeTruthy()
  })

  it('refuses something that is not a picture, a wrong business and a caller who is not the worker', async () => {
    const { brandId, estimateId } = await approved()
    await claim()
    const other = await addBrand(stack, `photo-other-${(n += 1)}`)
    expect((await worker(`/ai-pictures/${estimateId}/image`, { raw: jpeg, brand: other })).status).toBe(404)
    expect(
      (await worker(`/ai-pictures/${estimateId}/image`, { raw: jpeg, brand: brandId, secret: 'nope' }))
        .status,
    ).toBe(401)
    const junk = await worker(`/ai-pictures/${estimateId}/image`, {
      raw: Buffer.from('not a picture'),
      brand: brandId,
    })
    expect(junk.status).toBe(400)
    expect(await estimate(estimateId)).toMatchObject({ state: 'approved', content_item_id: null })
    expect(await charges(brandId)).toEqual([])
  })

  it('is not handed to the worker while the business is stopped', async () => {
    const { brandId, estimateId } = await approved()
    await q(`insert into app.kill_switch (brand_id, scope, active, set_by) values ($1, 'brand', true, $2)`, [
      brandId,
      adminId,
    ])
    expect((await claim()).picture).toBeNull()
    expect((await estimate(estimateId)).make_error).toBeTruthy()
  })
})
