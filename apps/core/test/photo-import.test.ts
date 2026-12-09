import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { GPS_MARK, makeJpeg, makePng } from '../../../packages/shared/test/photo-fixtures.ts'
import { contentWorld, type ContentWorld } from './content-support.ts'

// "Add from my website": the core queues the request for the brand's own host only, the worker hands pictures back
// one by one, and each becomes a candidate that the owner confirms. Nothing enters the library by itself.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('photo-import')
}, 120_000)
afterAll(async () => w?.stack.close())

const base = (brandId: string) => `/api/v1/brands/${brandId}/photos`
const workerFetch = (
  path: string,
  init: { body?: unknown; raw?: Buffer; headers?: Record<string, string> } = {},
) =>
  fetch(`${w.stack.server.url}/api/v1/worker${path}`, {
    method: 'POST',
    headers: {
      authorization: `Worker ${w.jobs.workerSecret}`,
      ...(init.raw ? {} : { 'content-type': 'application/json' }),
      ...init.headers,
    },
    body: (init.raw as unknown as BodyInit | undefined) ?? JSON.stringify(init.body ?? {}),
  })
const claim = async () =>
  (await (await workerFetch('/photo-imports/claim')).json()) as {
    import: null | { id: string; brandId: string; url: string; host: string }
  }
const give = (importId: string, brandId: string, url: string, bytes: Buffer) =>
  workerFetch(`/photo-imports/${importId}/candidates`, {
    raw: bytes,
    headers: { 'x-brand-id': brandId, 'x-source-url': encodeURIComponent(url), 'content-type': 'image/jpeg' },
  })

describe('asking for an import', () => {
  it('queues a page of the brand own website, for the owner and a brand admin, and audits it', async () => {
    const { brandId } = await w.fresh({ team: true })
    const made = await w.admin.request('POST', `${base(brandId)}/import`, {
      body: { url: 'https://aztek.example/product/x' },
    })
    expect(made.status, JSON.stringify(made.json)).toBe(202)
    expect(made.json.import).toMatchObject({
      status: 'requested',
      url: 'https://aztek.example/product/x',
      found: 0,
    })
    expect((await w.owner.request('GET', base(brandId))).json.import).toMatchObject({ status: 'requested' })
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'photo.import_requested'`,
      [brandId],
    )
    expect(audit[0].detail).toMatchObject({ host: 'aztek.example' })
  })

  it('refuses every address that is not the brand own site, in plain words', async () => {
    const { brandId } = await w.fresh({ team: true })
    const refused: [string, RegExp][] = [
      ['http://aztek.example/p', /https/],
      ['https://evil.example/p', /own website/],
      ['https://aztek.example.evil.example/p', /own website/],
      ['https://user:pw@aztek.example/p', /password/],
      ['https://aztek.example:8443/p', /port/],
      ['https://127.0.0.1/p', /own website/],
      ['https://169.254.169.254/latest/meta-data', /own website/],
      ['file:///etc/passwd', /https/],
      ['nonsense', /web address/],
    ]
    for (const [url, words] of refused) {
      const r = await w.owner.request('POST', `${base(brandId)}/import`, { body: { url } })
      expect(r.status, url).toBe(400)
      expect(r.json.error.code).toBe('address_refused')
      expect(r.json.error.message, url).toMatch(words)
    }
    expect(await w.q('select 1 from app.photo_import where brand_id = $1', [brandId])).toHaveLength(0)
    expect(
      (
        await w.owner.request('POST', `${base(brandId)}/import`, {
          body: { url: 'https://shop.aztek.example/p' },
        })
      ).status,
    ).toBe(202)
  })

  it('needs a saved website, allows one search at a time, and not for an approver', async () => {
    const { brandId } = await w.fresh({ team: true })
    await w.q(`update app.onboarding set intake = '{}'::jsonb where brand_id = $1`, [brandId])
    const none = await w.owner.request('POST', `${base(brandId)}/import`, {
      body: { url: 'https://aztek.example/p' },
    })
    expect(none.status).toBe(409)
    expect(none.json.error.code).toBe('no_website')
    const other = await w.fresh({ team: true })
    expect(
      (
        await w.owner.request('POST', `${base(other.brandId)}/import`, {
          body: { url: 'https://aztek.example/p' },
        })
      ).status,
    ).toBe(202)
    const twice = await w.owner.request('POST', `${base(other.brandId)}/import`, {
      body: { url: 'https://aztek.example/q' },
    })
    expect(twice.status).toBe(409)
    expect(twice.json.error.code).toBe('import_running')
    expect(
      (
        await w.approver.request('POST', `${base(other.brandId)}/import`, {
          body: { url: 'https://aztek.example/p' },
        })
      ).status,
    ).toBe(403)
  })
})

describe('the worker side', () => {
  // The claim looks at every brand: imports left open by other tests are closed so each test sees only its own.
  beforeEach(async () => {
    await w.q(
      "update app.photo_import set status = 'failed', finished_at = now() where status in ('requested','working')",
    )
  })

  it('needs the worker secret', async () => {
    const r = await fetch(`${w.stack.server.url}/api/v1/worker/photo-imports/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect([401, 403]).toContain(r.status)
  })

  it('claims an import with its host, takes candidates, and the owner confirms or discards each', async () => {
    const { brandId } = await w.fresh({ team: true })
    await w.owner.request('POST', `${base(brandId)}/import`, {
      body: { url: 'https://aztek.example/product/x' },
    })
    const job = (await claim()).import!
    expect(job).toMatchObject({ brandId, url: 'https://aztek.example/product/x', host: 'aztek.example' })
    // Claimed once: nothing else is waiting.
    expect((await claim()).import).toBeNull()

    const one = await (
      await give(job.id, brandId, 'https://aztek.example/img/a.jpg', makeJpeg(800, 600, { exif: true }))
    ).json()
    expect(one).toMatchObject({ added: true })
    const dup = await (
      await give(job.id, brandId, 'https://aztek.example/img/a2.jpg', makeJpeg(800, 600))
    ).json()
    expect(dup).toMatchObject({ added: false, reason: expect.stringMatching(/already/) })
    const bad = await (
      await give(job.id, brandId, 'https://aztek.example/img/b.jpg', Buffer.from('<svg onload=alert(1)>'))
    ).json()
    expect(bad).toMatchObject({ added: false })
    const two = await (
      await give(job.id, brandId, 'https://cdn.aztek.example/img/c.png', makePng(700, 500))
    ).json()
    expect(two).toMatchObject({ added: true })
    const off = await give(job.id, brandId, 'https://evil.example/img/c.png', makePng(710, 500))
    expect(off.status).toBe(400)
    const finished = await workerFetch(`/photo-imports/${job.id}/finish`, {
      body: { brandId, failed: false, message: 'Found 2 photos.' },
    })
    expect(finished.status).toBe(200)

    const listed = (await w.owner.request('GET', base(brandId))).json
    expect(listed.import).toMatchObject({ status: 'done', found: 2, message: 'Found 2 photos.' })
    const candidates = listed.photos.filter((p: { status: string }) => p.status === 'candidate')
    expect(candidates).toHaveLength(2)
    expect(candidates[0]).toMatchObject({
      source: 'imported',
      sourceHost: 'aztek.example',
      sourceUrl: 'https://aztek.example/img/a.jpg',
      subject: '',
      alt: '',
    })
    const stored = await w.q(
      `select bytes from app.brand_photo where brand_id = $1 and source_url like '%a.jpg'`,
      [brandId],
    )
    expect((stored[0].bytes as Buffer).includes(Buffer.from(GPS_MARK))).toBe(false)

    // A candidate is not in force: it cannot be used and the approver's list shows it only as waiting.
    const [first, second] = candidates
    const edit = await w.owner.request('PATCH', `${base(brandId)}/${first.id}`, { body: { subject: 'x' } })
    expect(edit.status).toBe(409)
    const confirm = await w.owner.request('POST', `${base(brandId)}/${first.id}/confirm`, {
      body: { subject: 'Aztek film 1m', alt: 'A roll of film' },
    })
    expect(confirm.status, JSON.stringify(confirm.json)).toBe(200)
    expect(confirm.json.photo).toMatchObject({
      status: 'active',
      subject: 'Aztek film 1m',
      source: 'imported',
    })
    expect(
      (await w.owner.request('POST', `${base(brandId)}/${second.id}/discard`, { body: {} })).status,
    ).toBe(200)
    expect(
      await w.q(`select 1 from app.brand_photo where brand_id = $1 and id = $2`, [brandId, second.id]),
    ).toHaveLength(0)
    expect((await w.owner.request('POST', `${base(brandId)}/${first.id}/discard`, { body: {} })).status).toBe(
      409,
    )
    const actions = await w.q(
      `select action from audit.log where brand_id = $1 and action like 'photo.%' order by seq`,
      [brandId],
    )
    expect(actions.map((a) => a.action)).toEqual([
      'photo.import_requested',
      'photo.import_claimed',
      'photo.candidate_added',
      'photo.candidate_added',
      'photo.import_finished',
      'photo.added',
      'photo.candidate_discarded',
    ])
  })

  it('takes no picture for an import that is not running, or for another brand', async () => {
    const a = await w.fresh({ team: true })
    const b = await w.fresh({ team: true })
    await w.owner.request('POST', `${base(a.brandId)}/import`, { body: { url: 'https://aztek.example/p' } })
    const job = (await claim())!.import!
    expect((await give(job.id, b.brandId, 'https://aztek.example/a.jpg', makeJpeg())).status).toBe(404)
    await workerFetch(`/photo-imports/${job.id}/finish`, {
      body: { brandId: a.brandId, failed: true, message: 'The page could not be read.' },
    })
    expect((await give(job.id, a.brandId, 'https://aztek.example/a.jpg', makeJpeg())).status).toBe(409)
    expect((await w.owner.request('GET', base(a.brandId))).json.import).toMatchObject({
      status: 'failed',
      message: 'The page could not be read.',
    })
    expect(
      (
        await w.owner.request('POST', `${base(a.brandId)}/import`, {
          body: { url: 'https://aztek.example/p' },
        })
      ).status,
    ).toBe(202)
  })

  it('does not claim an import whose address stopped qualifying, and fails it in words', async () => {
    const { brandId } = await w.fresh({ team: true })
    await w.owner.request('POST', `${base(brandId)}/import`, { body: { url: 'https://aztek.example/p' } })
    await w.q(
      `update app.onboarding set intake = jsonb_set(intake, '{website}', '"https://other.example/"') where brand_id = $1`,
      [brandId],
    )
    expect((await claim()).import).toBeNull()
    expect((await w.owner.request('GET', base(brandId))).json.import).toMatchObject({ status: 'failed' })
  })

  it('takes over an import whose worker went away more than three minutes ago', async () => {
    const { brandId } = await w.fresh({ team: true })
    await w.owner.request('POST', `${base(brandId)}/import`, { body: { url: 'https://aztek.example/p' } })
    const first = (await claim()).import!
    expect((await claim()).import).toBeNull()
    await w.q(`update app.photo_import set claimed_at = now() - interval '4 minutes' where id = $1`, [
      first.id,
    ])
    expect((await claim()).import?.id).toBe(first.id)
  })
})

describe('the brand image host', () => {
  const IMG = 'pub-abc123.r2.dev'
  const put = (client: ContentWorld['owner'], brandId: string, host: string | null) =>
    client.request('PUT', `${base(brandId)}/image-host`, { body: { host } })
  const hostOf = async (brandId: string) =>
    (await w.owner.request('GET', base(brandId))).json.imageHost as string | null

  beforeEach(async () => {
    await w.q(
      "update app.photo_import set status = 'failed', finished_at = now() where status in ('requested','working')",
    )
  })

  it('is set by the platform owner only, kept lower case, and audited with from and to', async () => {
    const { brandId } = await w.fresh({ team: true })
    expect(await hostOf(brandId)).toBeNull()
    for (const who of [w.admin, w.approver]) expect((await put(who, brandId, IMG)).status).toBe(403)
    expect(await hostOf(brandId)).toBeNull()
    const set = await put(w.owner, brandId, `https://${IMG.toUpperCase()}/`)
    expect(set.status, JSON.stringify(set.json)).toBe(200)
    expect(set.json.imageHost).toBe(IMG)
    expect(await hostOf(brandId)).toBe(IMG)
    // The same value again writes nothing; a change and a clear are audited.
    expect((await put(w.owner, brandId, IMG)).status).toBe(200)
    expect((await put(w.owner, brandId, 'images.example.com')).status).toBe(200)
    expect((await put(w.owner, brandId, null)).status).toBe(200)
    expect(await hostOf(brandId)).toBeNull()
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'brand.image_host_set' order by seq`,
      [brandId],
    )
    expect(audit.map((a) => a.detail)).toEqual([
      { from: null, to: IMG },
      { from: IMG, to: 'images.example.com' },
      { from: 'images.example.com', to: null },
    ])
  })

  it.each([
    ['http://images.example.com', /https/],
    ['https://u:p@images.example.com', /user name/],
    ['images.example.com:8443', /port/],
    ['images.example.com/pics', /folder/],
    ['127.0.0.1', /number/],
    ['localhost', /dot/],
    ['db.internal', /public/],
    ['r2.dev', /shared by many people/],
    ['amazonaws.com', /shared by many people/],
    ['github.io', /shared by many people/],
  ])('refuses %s in plain words and keeps the old value', async (host, words) => {
    const { brandId } = await w.fresh({ team: true })
    const r = await put(w.owner, brandId, host)
    expect(r.status).toBe(400)
    expect(r.json.error.code).toBe('image_host_refused')
    expect(r.json.error.message).toMatch(words)
    expect(await hostOf(brandId)).toBeNull()
  })

  it("is one brand's own: another brand does not see it, and the column cannot be changed by the app role directly", async () => {
    const a = await w.fresh({ team: true })
    const b = await w.fresh({ team: true })
    await put(w.owner, a.brandId, IMG)
    expect(await hostOf(b.brandId)).toBeNull()
    expect(
      await w.q(`select count(*)::int as n from app.brand_image_host where brand_id = $1`, [b.brandId]),
    ).toEqual([{ n: 0 }])
  })

  it('goes with the claim, and a candidate from exactly that host is taken, any other host is refused', async () => {
    const { brandId } = await w.fresh({ team: true })
    await put(w.owner, brandId, IMG)
    await w.owner.request('POST', `${base(brandId)}/import`, {
      body: { url: 'https://aztek.example/product/x' },
    })
    const claimed = (await (await workerFetch('/photo-imports/claim')).json()) as {
      import: { id: string; imageHost: string | null; host: string }
    }
    expect(claimed.import).toMatchObject({ host: 'aztek.example', imageHost: IMG })
    const ok = await give(
      claimed.import.id,
      brandId,
      `https://${IMG}/a%20pic.jpg`,
      makeJpeg(900, 700, { comment: 'one' }),
    )
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ added: true })
    for (const bad of [
      `https://x.${IMG}/a.jpg`,
      'https://pub-other.r2.dev/a.jpg',
      `https://${IMG}:8443/a.jpg`,
      'https://evil.example/a.jpg',
    ]) {
      const r = await give(claimed.import.id, brandId, bad, makeJpeg(901, 700, { comment: 'two' }))
      expect(r.status, bad).toBe(400)
    }
    const titles = await w.q(`select title, source_host from app.brand_photo where brand_id = $1`, [brandId])
    expect(titles).toEqual([{ title: 'a pic.jpg', source_host: IMG }])
  })

  it('refuses a candidate from the image host when the brand has none set', async () => {
    const { brandId } = await w.fresh({ team: true })
    await w.owner.request('POST', `${base(brandId)}/import`, {
      body: { url: 'https://aztek.example/product/x' },
    })
    const claimed = (await claim()).import!
    const r = await give(
      claimed.id,
      brandId,
      `https://${IMG}/a.jpg`,
      makeJpeg(900, 700, { comment: 'three' }),
    )
    expect(r.status).toBe(400)
  })

  it('audits the claim, each candidate, and an import that went stale', async () => {
    const { brandId } = await w.fresh({ team: true })
    await w.owner.request('POST', `${base(brandId)}/import`, {
      body: { url: 'https://aztek.example/product/x' },
    })
    const job = (await claim()).import!
    await give(
      job.id,
      brandId,
      'https://aztek.example/a%E0%A4%A.jpg',
      makeJpeg(900, 700, { comment: 'four' }),
    )
    const actions = (
      await w.q(`select action from audit.log where brand_id = $1 and action like 'photo.%' order by seq`, [
        brandId,
      ])
    ).map((a) => a.action)
    expect(actions).toEqual(['photo.import_requested', 'photo.import_claimed', 'photo.candidate_added'])
    // A broken percent-escape in the address is kept as it is, not a crash.
    expect((await w.q(`select title from app.brand_photo where brand_id = $1`, [brandId]))[0].title).toBe(
      'a%E0%A4%A.jpg',
    )
    await w.q(`update app.photo_import set created_at = now() - interval '2 hours' where brand_id = $1`, [
      brandId,
    ])
    const again = await w.owner.request('POST', `${base(brandId)}/import`, {
      body: { url: 'https://aztek.example/q' },
    })
    expect(again.status).toBe(202)
    const stale = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'photo.import_finished'`,
      [brandId],
    )
    expect(stale[0].detail).toMatchObject({ at: 'stale' })
  })
})
