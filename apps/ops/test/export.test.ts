import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, seedBrand, type TestDatabase } from '@mkt/db/testing'
import { ERASE_TABLES, KEPT_TABLES } from '../src/erase.ts'
import { EXPORT_TABLES, NOT_EXPORTED, Refused, exportBrand, trimProvenance } from '../src/export.ts'

const OWNER = 'owner@export.test'
const mine = randomUUID()
const other = randomUUID()
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('mine picture bytes')])

// Over several 2 MB pieces, with the first bytes of a WebM file.
const video = Buffer.alloc(5 * 1024 * 1024 + 7, 'frame')
video.set([0x1a, 0x45, 0xdf, 0xa3])
const videoSha = createHash('sha256').update(video).digest('hex')
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>mine</title></svg>'
const svgSha = createHash('sha256').update(svg).digest('hex')

let db: TestDatabase
let adminUrl: string
let photo: string

// The files of a tar, by name.
function untar(tar: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  for (let at = 0; at + 512 <= tar.length;) {
    const name = tar
      .subarray(at, at + 100)
      .toString()
      .replace(/\0.*$/s, '')
    if (!name) break
    const size = Number.parseInt(tar.subarray(at + 124, at + 135).toString(), 8)
    out.set(name, tar.subarray(at + 512, at + 512 + size))
    at += 512 + Math.ceil(size / 512) * 512
  }
  return out
}

async function userId(email: string, brandId?: string): Promise<string> {
  const { rows } = await db.admin.query<{ id: string }>(
    'insert into auth."user" (name, email, "emailVerified") values ($1, $1, true) returning id',
    [email],
  )
  if (brandId)
    await db.admin.query(
      `insert into app.membership (brand_id, user_id, role) values ($1, $2, 'brand_admin')`,
      [brandId, rows[0]!.id],
    )
  return rows[0]!.id
}

async function addPhoto(brandId: string, bytes: Buffer): Promise<string> {
  const { rows } = await db.admin.query<{ id: string }>(
    `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
     values ($1, 'active', $2, $3, 'image/png', 400, 400, $4, 'A photo', 'A picture', 'A product', 'uploaded') returning id`,
    [brandId, bytes, bytes.length, createHash('sha256').update(bytes).digest('hex')],
  )
  return rows[0]!.id
}

const run = async (over: Partial<Parameters<typeof exportBrand>[0]> = {}): Promise<Map<string, Buffer>> => {
  const chunks: Buffer[] = []
  await exportBrand({
    adminUrl,
    slug: 'mine',
    byEmail: OWNER,
    write: async (chunk) => {
      chunks.push(chunk)
    },
    ...over,
  })
  return untar(Buffer.concat(chunks))
}

beforeAll(async () => {
  requireDatabase()
  db = await createTestDatabase()
  adminUrl = (db.admin as unknown as { options: { connectionString: string } }).options.connectionString
  await seedBrand(db, mine, 'mine')
  await seedBrand(db, other, 'other')
  const owner = await userId(OWNER)
  await db.admin.query('insert into app.platform_owner (user_id) values ($1)', [owner])
  await userId('admin@mine.test', mine)
  await userId('admin@other.test', other)
  photo = await addPhoto(mine, png)
  await db.admin.query(
    `insert into app.post_video (brand_id, sha256, media_type, byte_length, bytes) values ($1, $2, 'video/webm', $3, $4)`,
    [mine, videoSha, video.length, video],
  )
  await db.admin.query('insert into app.post_picture (brand_id, sha256, svg) values ($1, $2, $3)', [
    mine,
    svgSha,
    svg,
  ])
  await db.admin.query(
    `insert into app.site_report (brand_id, state, site_url, business_name, engines)
     values ($1, 'ready', 'https://mine.example', 'Mine', '[{"engine":"gemini","note":"not for customers"}]')`,
    [mine],
  )
  await db.admin.query(
    `insert into app.account_link (brand_id, platform, handle, added_by) values ($1, 'meta', '@mine', $2)`,
    [mine, owner],
  )
  await db.admin.query(
    `insert into app.onboarding (brand_id, intake) values ($1, '{"competitors":["Rival Co"]}')
     on conflict (brand_id) do update set intake = excluded.intake`,
    [mine],
  )
  await addPhoto(other, Buffer.concat([png, Buffer.from('not yours')]))
}, 120_000)
afterAll(async () => db?.drop())

describe('a copy of a business’s data', () => {
  it('decides for every table that holds a business whether it goes into the copy', () => {
    for (const table of [...ERASE_TABLES, ...KEPT_TABLES])
      expect([table, EXPORT_TABLES.includes(table) !== NOT_EXPORTED.includes(table)]).toEqual([table, true])
  })

  it('has had every column of every copied table looked at', async () => {
    // A new column goes into the copy unless export.ts says otherwise: decide there, then add it to this list.
    const { rows } = await db.admin.query<{ line: string }>(
      `select table_name || ': ' || string_agg(column_name, ' ' order by ordinal_position) as line
         from information_schema.columns where table_schema = 'app' and table_name = any($1)
        group by table_name order by table_name collate "C"`,
      [['app.brand', ...EXPORT_TABLES].map((t) => t.slice('app.'.length))],
    )
    const listed = readFileSync(new URL('export-columns.txt', import.meta.url), 'utf8')
      .trim()
      .split('\n')
    expect(rows.map((r) => r.line)).toEqual(listed)
  })

  it('writes videos and pictures as files, and what the customer typed in', async () => {
    const files = await run()
    expect(files.get(`files/app.post_video/${videoSha}-bytes.webm`)!.equals(video)).toBe(true)
    expect(files.get(`files/app.post_picture/${svgSha}-svg.svg`)!.toString()).toBe(svg)
    const json = (name: string) => files.get(`data/${name}.json`)!.toString()
    expect(json('app.post_picture')).toContain(`files/app.post_picture/${svgSha}-svg.svg`)
    expect(json('app.account_link')).toContain('@mine')
    expect(json('app.onboarding')).toContain('Rival Co')
  })

  it('leaves out what the customer is not shown', async () => {
    const files = await run()
    expect(Buffer.concat([...files.values()]).includes('not for customers')).toBe(false)
    const report = JSON.parse(files.get('data/app.site_report.json')!.toString())[0]
    expect(Object.keys(report)).toContain('business_name')
    expect(Object.keys(report)).not.toContain('engines')
    expect(
      trimProvenance({
        source: 'copywriter',
        alternatives: [{ notes: 'x' }],
        scores: 3,
        pictureSha256: 'abc',
      }),
    ).toEqual({ source: 'copywriter', pictureSha256: 'abc' })
  })

  it('is for the platform owner, for a business that exists', async () => {
    await expect(run({ byEmail: 'admin@mine.test' })).rejects.toThrow(Refused)
    await expect(run({ slug: 'nobody' })).rejects.toThrow(/no business/)
  })

  it('holds that business’s records and files, and nobody else’s', async () => {
    const files = await run()
    expect(files.get(`files/app.brand_photo/${photo}-bytes.png`)).toEqual(png)
    const photos = JSON.parse(files.get('data/app.brand_photo.json')!.toString())
    expect(photos).toHaveLength(1)
    expect(photos[0]).toMatchObject({
      id: photo,
      title: 'A photo',
      bytes: `files/app.brand_photo/${photo}-bytes.png`,
    })
    expect(JSON.parse(files.get('data/app.brand.json')!.toString())[0]).toMatchObject({ slug: 'mine' })
    expect(JSON.parse(files.get('data/people.json')!.toString())).toContainEqual(
      expect.objectContaining({ email: 'admin@mine.test', role: 'brand_admin' }),
    )
    const everything = Buffer.concat([...files.values()]).toString()
    expect(everything).not.toContain(other)
    expect(everything).not.toContain('not yours')
    expect(everything).not.toContain('admin@other.test')
  })

  it('is written into the business’s audit record', async () => {
    const { rows } = await db.admin.query(
      `select 1 from audit.log where brand_id = $1 and action = 'brand.exported'`,
      [mine],
    )
    expect(rows.length).toBeGreaterThan(0)
  })
})
