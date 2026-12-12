import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  GPS_MARK,
  makeJpeg,
  makePng,
  makeTransparentPng,
  makeWebp,
} from '../../../packages/shared/test/photo-fixtures.ts'
import { photoHasAlpha } from '@mkt/shared'
import { contentWorld, type ContentWorld } from './content-support.ts'
import { viewerOf } from './post-support.ts'

// The brand photo library: what goes in, who may do what, and that one brand never sees another's photos.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('photos')
}, 120_000)
afterAll(async () => w?.stack.close())

const base = (brandId: string) => `/api/v1/brands/${brandId}/photos`
const enc = encodeURIComponent

async function upload(
  client: { request: ContentWorld['owner']['request'] },
  brandId: string,
  bytes: Buffer,
  words: { subject?: string | null; alt?: string | null; name?: string; type?: string } = {},
) {
  const headers: Record<string, string> = {
    'content-type': words.type ?? 'image/jpeg',
    'x-file-name': enc(words.name ?? 'bottle.jpg'),
  }
  if (words.subject !== null) headers['x-photo-subject'] = enc(words.subject ?? 'Water Marks Remover 1L')
  if (words.alt !== null) headers['x-photo-alt'] = enc(words.alt ?? 'A one litre bottle on a white table')
  return client.request('POST', base(brandId), { raw: bytes, headers })
}

describe('adding a photo', () => {
  it('stores a JPEG without its EXIF, reads its size from the bytes, lists it and serves it back safely', async () => {
    const { brandId } = await w.fresh({ team: true })
    const dirty = makeJpeg(900, 700, { exif: true, comment: 'phone' })
    const made = await upload(w.owner, brandId, dirty)
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    expect(made.json.photo).toMatchObject({
      status: 'active',
      mime: 'image/jpeg',
      width: 900,
      height: 700,
      subject: 'Water Marks Remover 1L',
      alt: 'A one litre bottle on a white table',
      title: 'bottle.jpg',
      source: 'uploaded',
    })
    expect(made.json.photo).not.toHaveProperty('bytes')
    const stored = await w.q('select bytes, sha256, size_bytes from app.brand_photo where brand_id = $1', [
      brandId,
    ])
    const bytes = stored[0].bytes as Buffer
    expect(bytes.includes(Buffer.from(GPS_MARK))).toBe(false)
    expect(bytes.length).toBe(stored[0].size_bytes)
    expect(stored[0].sha256).toBe(createHash('sha256').update(bytes).digest('hex'))

    const listed = await w.approver.request('GET', base(brandId))
    expect(listed.status).toBe(200)
    expect(listed.json.photos.map((p: { id: string }) => p.id)).toEqual([made.json.photo.id])

    const file = await w.approver.request('GET', `${base(brandId)}/${made.json.photo.id}/file`)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toBe('image/jpeg')
    expect(file.headers.get('x-content-type-options')).toBe('nosniff')
    expect(file.headers.get('content-security-policy')).toMatch(/default-src 'none'/)
  })

  it('accepts a PNG and a WebP, and audits each addition without the bytes', async () => {
    const { brandId } = await w.fresh({ team: true })
    expect((await upload(w.admin, brandId, makePng(800, 600), { type: 'image/png' })).status).toBe(201)
    expect(
      (await upload(w.admin, brandId, makeWebp(800, 600), { type: 'image/webp', subject: 'Degreaser' }))
        .status,
    ).toBe(201)
    const audit = await w.q(
      `select action, detail from audit.log where brand_id = $1 and action = 'photo.added' order by seq`,
      [brandId],
    )
    expect(audit).toHaveLength(2)
    expect(audit[0].detail).toMatchObject({ source: 'uploaded', mime: 'image/png' })
    expect(JSON.stringify(audit)).not.toMatch(/iVBOR|base64/)
  })

  it('keeps the transparency of a cut-out PNG or WebP through the whole pipeline, and says so in the list', async () => {
    const { brandId } = await w.fresh({ team: true })
    const png = makeTransparentPng(800)
    const made = await upload(w.owner, brandId, png, {
      type: 'image/png',
      name: 'bottle-cutout.png',
      subject: 'Water Marks Remover 1L',
      alt: 'A one litre bottle with a dark label',
    })
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    expect(made.json.photo).toMatchObject({ mime: 'image/png', width: 800, height: 800, transparent: true })
    const webp = await upload(w.owner, brandId, makeWebp(800, 800, { alpha: true, exif: true }), {
      type: 'image/webp',
      name: 'cutout.webp',
      subject: 'Water Marks Remover 1L',
    })
    expect(webp.status, JSON.stringify(webp.json)).toBe(201)
    expect(webp.json.photo).toMatchObject({ mime: 'image/webp', transparent: true })
    const plain = await upload(w.owner, brandId, makeJpeg(900, 700), { subject: 'Degreaser' })
    expect(plain.json.photo.transparent).toBe(false)
    const stored = await w.q(
      'select id, bytes from app.brand_photo where brand_id = $1 and id = any($2::uuid[])',
      [brandId, [made.json.photo.id, webp.json.photo.id]],
    )
    expect(stored).toHaveLength(2)
    for (const row of stored) expect(photoHasAlpha(row.bytes as Buffer), row.id).toBe(true)
    // The served file is the stored bytes: the transparent picture comes back transparent.
    const file = await w.owner.request('GET', `${base(brandId)}/${made.json.photo.id}/file`)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toBe('image/png')
    const listed = await w.owner.request('GET', base(brandId))
    expect(
      Object.fromEntries(
        listed.json.photos.map((p: { id: string; transparent: boolean }) => [p.id, p.transparent]),
      ),
    ).toEqual({
      [made.json.photo.id]: true,
      [webp.json.photo.id]: true,
      [plain.json.photo.id]: false,
    })
  })

  it('believes the bytes, never the declared type or the file name', async () => {
    const { brandId } = await w.fresh({ team: true })
    const hostile: [string, Buffer][] = [
      [
        'an SVG with a script',
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      ],
      ['an HTML page', Buffer.from('<html><script>alert(1)</script></html>')],
      ['a GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;')],
      ['a PDF', Buffer.from('%PDF-1.4 hello')],
      ['a JPEG header on nothing', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0])],
    ]
    for (const [name, bytes] of hostile) {
      const refused = await upload(w.owner, brandId, bytes, { type: 'image/png', name: 'photo.png' })
      expect(refused.status, name).toBe(415)
      expect(refused.json.error.code, name).toBe('unsupported_type')
    }
    // A real PNG that calls itself a PDF is still a PNG: the declared type is not read at all.
    expect(
      (await upload(w.owner, brandId, makePng(), { type: 'application/pdf', name: 'x.pdf' })).status,
    ).toBe(201)
    expect(
      await w.q('select count(*)::int as n from app.brand_photo where brand_id = $1', [brandId]),
    ).toEqual([{ n: 1 }])
  })

  it('refuses a file over 1.5 MB with the size in plain words', async () => {
    const { brandId } = await w.fresh({ team: true })
    const big = Buffer.concat([makeJpeg(), Buffer.alloc(1_572_864)])
    const refused = await upload(w.owner, brandId, big)
    expect(refused.status).toBe(413)
    expect(refused.json.error.code).toBe('too_large')
    expect(refused.json.error.message).toMatch(/1\.5 MB/)
    expect(await w.q('select 1 from app.brand_photo where brand_id = $1', [brandId])).toHaveLength(0)
  })

  it('keeps one copy of a picture: the same file, or the same pixels with other metadata, is a duplicate; a retired one can return', async () => {
    const { brandId } = await w.fresh({ team: true })
    const first = await upload(w.owner, brandId, makeJpeg(800, 600))
    expect(first.status).toBe(201)
    const again = await upload(w.owner, brandId, makeJpeg(800, 600, { exif: true }))
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('duplicate_photo')
    const retired = await w.owner.request('POST', `${base(brandId)}/${first.json.photo.id}/retire`, {
      body: {},
    })
    expect(retired.status).toBe(200)
    expect((await upload(w.owner, brandId, makeJpeg(800, 600))).status).toBe(201)
  })

  it('needs the product and a description, within their limits', async () => {
    const { brandId } = await w.fresh({ team: true })
    for (const words of [
      { subject: null },
      { alt: null },
      { subject: '   ' },
      { subject: 'x'.repeat(121) },
      { alt: 'y'.repeat(301) },
    ]) {
      const refused = await upload(w.owner, brandId, makeJpeg(), words)
      expect(refused.status, JSON.stringify(words)).toBe(400)
      expect(refused.json.error.code).toBe('photo_words')
    }
  })

  it('holds at most 40 photos in force', async () => {
    const { brandId } = await w.fresh({ team: true })
    for (let i = 0; i < 40; i++)
      await w.q(
        `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
         values ($1, 'active', '\\x89504e47', 4, 'image/png', 800, 600, $2, 't', 'a', 's', 'uploaded')`,
        [brandId, String(i).padStart(64, '0')],
      )
    const full = await upload(w.owner, brandId, makeJpeg())
    expect(full.status).toBe(409)
    expect(full.json.error.code).toBe('library_full')
  })
})

describe('who may do what', () => {
  it('lets the owner and a brand admin change the library, an approver only look, a viewer nothing', async () => {
    const { brandId } = await w.fresh({ team: true })
    const made = await upload(w.admin, brandId, makeJpeg())
    expect(made.status).toBe(201)
    const id = made.json.photo.id
    const viewer = await viewerOf(w, brandId, 'photos')
    expect((await upload(w.approver, brandId, makeJpeg(801, 600))).status).toBe(403)
    expect((await w.approver.request('POST', `${base(brandId)}/${id}/retire`, { body: {} })).status).toBe(403)
    expect(
      (await w.approver.request('PATCH', `${base(brandId)}/${id}`, { body: { subject: 'x' } })).status,
    ).toBe(403)
    expect(
      (
        await w.approver.request('POST', `${base(brandId)}/import`, {
          body: { url: 'https://aztek.example/' },
        })
      ).status,
    ).toBe(403)
    expect((await w.approver.request('GET', base(brandId))).status).toBe(200)
    expect((await viewer.request('GET', base(brandId))).status).toBe(403)
    expect((await viewer.request('GET', `${base(brandId)}/${id}/file`)).status).toBe(403)
    expect(
      (
        await w.owner.request('PATCH', `${base(brandId)}/${id}`, {
          body: { subject: 'Heavy Duty Degreaser 1L', alt: 'Another bottle' },
        })
      ).status,
    ).toBe(200)
  })

  it('edits the words and retires, each audited, and a retired photo is not listed or served for use', async () => {
    const { brandId } = await w.fresh({ team: true })
    const id = (await upload(w.owner, brandId, makeJpeg())).json.photo.id
    const edited = await w.owner.request('PATCH', `${base(brandId)}/${id}`, {
      body: { subject: 'Degreaser 1L', title: 'New title' },
    })
    expect(edited.json.photo).toMatchObject({
      subject: 'Degreaser 1L',
      title: 'New title',
      alt: 'A one litre bottle on a white table',
    })
    expect((await w.owner.request('PATCH', `${base(brandId)}/${id}`, { body: { subject: '' } })).status).toBe(
      400,
    )
    expect(
      (await w.owner.request('PATCH', `${base(brandId)}/${id}`, { body: { bytes: 'AAAA' } })).status,
    ).toBe(400)
    expect((await w.owner.request('POST', `${base(brandId)}/${id}/retire`, { body: {} })).status).toBe(200)
    expect((await w.owner.request('POST', `${base(brandId)}/${id}/retire`, { body: {} })).status).toBe(409)
    const listed = (await w.owner.request('GET', base(brandId))).json
    expect(listed.photos.map((x: { status: string }) => x.status)).toEqual(['retired'])
    expect(listed.limits).toMatchObject({ live: 0, stored: 1 })
    // A retired photo is deleted for good by its owner, and the audit says so.
    expect((await w.owner.request('DELETE', `${base(brandId)}/${id}`)).status).toBe(200)
    expect((await w.owner.request('GET', base(brandId))).json.photos).toEqual([])
    const audit = await w.q(
      `select action from audit.log where brand_id = $1 and action like 'photo.%' order by seq`,
      [brandId],
    )
    expect(audit.map((a) => a.action)).toEqual([
      'photo.added',
      'photo.edited',
      'photo.retired',
      'photo.deleted',
    ])
  })
})

describe('one brand never sees another brand photo', () => {
  it('answers 404 for a photo of another brand on every route, and never lists it', async () => {
    const a = await w.fresh({ team: true })
    const b = await w.fresh({ team: true })
    const id = (await upload(w.owner, a.brandId, makeJpeg())).json.photo.id
    expect((await w.owner.request('GET', base(b.brandId))).json.photos).toEqual([])
    expect((await w.owner.request('GET', `${base(b.brandId)}/${id}/file`)).status).toBe(404)
    expect(
      (await w.owner.request('PATCH', `${base(b.brandId)}/${id}`, { body: { subject: 'x' } })).status,
    ).toBe(404)
    expect((await w.owner.request('POST', `${base(b.brandId)}/${id}/retire`, { body: {} })).status).toBe(404)
    expect(
      (
        await w.owner.request('POST', `${base(b.brandId)}/${id}/confirm`, {
          body: { subject: 'x', alt: 'y' },
        })
      ).status,
    ).toBe(404)
    expect((await w.owner.request('POST', `${base(b.brandId)}/${id}/discard`, { body: {} })).status).toBe(404)
    expect((await w.owner.request('GET', `${base(a.brandId)}/${id}/file`)).status).toBe(200)
    // The same picture may be in both libraries.
    expect((await upload(w.owner, b.brandId, makeJpeg())).status).toBe(201)
  })

  it('refuses a new photo once the library stores its total, retired ones included, and says so plainly', async () => {
    const { brandId } = await w.fresh({ team: true })
    const bytes = makeJpeg(900, 700, { comment: 'seed' })
    await w.q(
      `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
       select $1, case when n <= 30 then 'active' else 'retired' end, $2::bytea, $3, 'image/jpeg', 900, 700,
              md5(n::text) || md5(n::text), 'p', 'a', 'Product ' || n, 'uploaded' from generate_series(1, 100) n`,
      [brandId, bytes, bytes.length],
    )
    const more = await upload(w.owner, brandId, makeJpeg(901, 701, { comment: 'one more' }))
    expect(more.status).toBe(409)
    expect(more.json.message ?? more.json.error?.message ?? JSON.stringify(more.json)).toMatch(
      /100 photos in all/,
    )
  })
})
