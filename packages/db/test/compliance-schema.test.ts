import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import { createTestDatabase, rollBackTo, seedBrand, type TestDatabase } from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
let db: TestDatabase
let userA: string

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  await seedBrand(db, A, 'brand-a')
  await seedBrand(db, B, 'brand-b')
  userA = (
    await db.admin.query<{ user_id: string }>('select user_id from app.membership where brand_id = $1', [A])
  ).rows[0]!.user_id
})
afterAll(async () => {
  await db?.drop()
})

const code = async (run: () => Promise<unknown>): Promise<string | null> =>
  run().then(
    () => null,
    (e: { code?: string }) => e.code ?? 'no_code',
  )

async function inTx<T>(brand: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: db.urlFor('app') })
  await client.connect()
  try {
    await client.query('begin')
    if (brand) await client.query("select set_config('app.brand_id', $1, true)", [brand])
    return await fn(client)
  } finally {
    await client.query('rollback').catch(() => undefined)
    await client.end()
  }
}

async function refused(c: pg.Client, run: () => Promise<unknown>): Promise<string | null> {
  await c.query('savepoint refusal')
  const got = await code(run)
  await c.query('rollback to savepoint refusal')
  return got
}

const RULES = JSON.stringify({ disclosures: [], prohibitedPhrases: [], maxHashtags: 5, aiImageLabel: null })

const profile = (
  c: pg.Client,
  brand: string,
  over: Partial<{ version: number; status: string; channel: string }> = {},
) =>
  c.query(
    `insert into app.compliance_profile_version
       (brand_id, market, channel, content_type, version, rules, review_date, status, approved_by, approved_at)
     values ($1, 'IN', $2, 'social_post', $3, $4, current_date + 365, $5, $6, $7) returning id`,
    [
      brand,
      over.channel ?? 'instagram',
      over.version ?? 1,
      RULES,
      over.status ?? 'draft',
      (over.status ?? 'draft') === 'approved' ? userA : null,
      (over.status ?? 'draft') === 'approved' ? new Date().toISOString() : null,
    ],
  )

const photo = (c: pg.Client, brand: string, sha = 'a'.repeat(64), status = 'active') =>
  c.query(
    `insert into app.brand_photo (brand_id, status, bytes, size_bytes, mime, width, height, sha256, title, alt, subject, source)
     values ($1, $2, '\\x89504e47', 4, 'image/png', 800, 600, $3, 'T', 'A bottle', 'Remover 1L', 'uploaded') returning id`,
    [brand, status, sha],
  )

describe('compliance profiles, photo rights, approved domains and the market (migration 0039)', () => {
  it('gives a brand the market IN', async () => {
    const r = await db.admin.query('select distinct market from app.brand')
    expect(r.rows).toEqual([{ market: 'IN' }])
  })

  it('allows one approved profile per market, channel and type, and a draft of the next version beside it', async () => {
    await inTx(A, async (c) => {
      await profile(c, A, { version: 1, status: 'approved' })
      expect(await refused(c, () => profile(c, A, { version: 2, status: 'approved' }))).toBe('23505')
      await profile(c, A, { version: 2 })
      // Another channel has its own approved profile.
      await profile(c, A, { version: 1, status: 'approved', channel: 'facebook' })
      // The same version number is not used twice.
      expect(await refused(c, () => profile(c, A, { version: 2 }))).toBe('23505')
    })
  })

  it('refuses an approved profile with no approver', async () => {
    await inTx(A, async (c) => {
      expect(
        await refused(c, () =>
          c.query(
            `insert into app.compliance_profile_version (brand_id, market, channel, content_type, version, rules, review_date, status)
             values ($1, 'IN', 'instagram', 'social_post', 1, $2, current_date + 1, 'approved')`,
            [A, RULES],
          ),
        ),
      ).toBe('23514')
    })
  })

  it('lets a draft’s rules change and refuses a change to the rules of an approved, superseded or expired one', async () => {
    await inTx(A, async (c) => {
      const draft = (await profile(c, A, { version: 1 })).rows[0].id
      const newRules = JSON.stringify({
        disclosures: [{ text: 'Ad', when: 'always' }],
        prohibitedPhrases: [],
        maxHashtags: 3,
        aiImageLabel: null,
      })
      await c.query('update app.compliance_profile_version set rules = $2 where id = $1', [draft, newRules])
      const approved = (await profile(c, A, { version: 2, status: 'approved', channel: 'linkedin' })).rows[0]
        .id
      expect(
        await refused(c, () =>
          c.query('update app.compliance_profile_version set rules = $2 where id = $1', [approved, newRules]),
        ),
      ).toBe('23514')
      await c.query("update app.compliance_profile_version set status = 'superseded' where id = $1", [
        approved,
      ])
      expect(
        await refused(c, () =>
          c.query('update app.compliance_profile_version set rules = $2 where id = $1', [approved, newRules]),
        ),
      ).toBe('23514')
      await c.query("update app.compliance_profile_version set status = 'expired' where id = $1", [approved])
      expect(
        await refused(c, () =>
          c.query('update app.compliance_profile_version set rules = $2 where id = $1', [approved, newRules]),
        ),
      ).toBe('23514')
    })
  })

  it('does not let the application role change a profile’s channel or number, or delete it', async () => {
    await inTx(A, async (c) => {
      const id = (await profile(c, A)).rows[0].id
      expect(
        await refused(c, () =>
          c.query("update app.compliance_profile_version set channel = 'facebook' where id = $1", [id]),
        ),
      ).toBe('42501')
      expect(await refused(c, () => c.query('delete from app.compliance_profile_version'))).toBe('42501')
    })
  })

  it('hides one brand’s profiles and domains from another', async () => {
    const own = new pg.Client({ connectionString: db.urlFor('migration') })
    await own.connect()
    try {
      await own.query('begin')
      await own.query("select set_config('app.brand_id', $1, true)", [A])
      await profile(own, A, { channel: 'linkedin' })
      await own.query("insert into app.approved_domain (brand_id, domain) values ($1, 'example.com')", [A])
      await own.query('commit')
    } finally {
      await own.end()
    }
    await inTx(B, async (c) => {
      expect((await c.query('select 1 from app.compliance_profile_version')).rowCount).toBe(0)
      expect((await c.query('select 1 from app.approved_domain')).rowCount).toBe(0)
      expect(
        await refused(c, () =>
          c.query("insert into app.approved_domain (brand_id, domain) values ($1, 'x.example.com')", [A]),
        ),
      ).toBe('42501')
    })
    await inTx(A, async (c) => {
      expect((await c.query('select 1 from app.approved_domain')).rowCount).toBe(1)
    })
  })

  it('refuses a domain that is not lower-case registrable form, or is added twice', async () => {
    await inTx(A, async (c) => {
      const add = (d: string) =>
        c.query('insert into app.approved_domain (brand_id, domain) values ($1, $2)', [A, d])
      for (const bad of ['Example.COM', 'localhost', 'a b.com', 'http://example.com', '-x.com', '.com']) {
        expect(await refused(c, () => add(bad)), bad).toBe('23514')
      }
      await add('good-site.co.in')
      expect(await refused(c, () => add('good-site.co.in'))).toBe('23505')
    })
  })

  it('records a photo’s right, and refuses people shown with no note once the right is confirmed', async () => {
    await inTx(A, async (c) => {
      const id = (await photo(c, A)).rows[0].id
      await c.query(
        'update app.brand_photo set rights_confirmed_at = now(), rights_confirmed_by = $2, people_shown = false where id = $1',
        [id, userA],
      )
      expect(
        await refused(c, () =>
          c.query('update app.brand_photo set people_shown = true, consent_note = null where id = $1', [id]),
        ),
      ).toBe('23514')
      await c.query(
        "update app.brand_photo set people_shown = true, consent_note = 'Both agreed in writing' where id = $1",
        [id],
      )
    })
  })

  it('keeps the rights of a retired photo as they were', async () => {
    await inTx(A, async (c) => {
      const id = (await photo(c, A, 'b'.repeat(64))).rows[0].id
      await c.query("update app.brand_photo set status = 'retired', decided_at = now() where id = $1", [id])
      expect(
        await refused(c, () =>
          c.query(
            'update app.brand_photo set rights_confirmed_at = now(), rights_confirmed_by = $2, people_shown = false where id = $1',
            [id, userA],
          ),
        ),
      ).toBe('P0001')
    })
  })

  it('takes migration 0039 off: the tables and columns are gone', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 38)
      const left = await own.admin.query(
        `select (select count(*)::int from pg_tables where schemaname = 'app' and tablename in ('compliance_profile_version','approved_domain')) as tables,
                (select count(*)::int from information_schema.columns where table_name = 'brand_photo' and column_name = 'rights_confirmed_at') as photo_cols,
                (select count(*)::int from information_schema.columns where table_name = 'brand' and column_name = 'market') as market`,
      )
      expect(left.rows[0]).toEqual({ tables: 0, photo_cols: 0, market: 0 })
    } finally {
      await own.drop()
    }
  })
})
