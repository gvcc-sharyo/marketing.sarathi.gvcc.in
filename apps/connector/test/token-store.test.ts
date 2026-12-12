import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPool, withBrand, type Pool } from '@mkt/db'
import { createTestDatabase, type TestDatabase } from '@mkt/db/testing'
import { requireDatabase } from '@mkt/test-support'
import { unwrapDataKey } from '../src/crypto.ts'
import { createTokenStore, rewrapAll } from '../src/token-store.ts'

let db: TestDatabase
let pool: Pool
let brandA: string
let brandB: string
let connA: string
let connB: string
const master = randomBytes(32)
const TOKENS = {
  accessToken: 'EAAB-plain-access-token-aaaa',
  refreshToken: 'plain-refresh-token-bbbb',
  expiresAt: null,
}

async function addConnection(brandId: string): Promise<string> {
  const r = await db.admin.query(
    `insert into app.connection (brand_id, platform, mode, account_id, account_name)
     values ($1, 'instagram', 'standin', 'acct', 'Account') returning id`,
    [brandId],
  )
  return r.rows[0].id
}

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  pool = createPool(db.urlFor('connection'))
  brandA = (await db.admin.query("select app.create_brand('ts-a', 'ts-a') as id")).rows[0].id
  brandB = (await db.admin.query("select app.create_brand('ts-b', 'ts-b') as id")).rows[0].id
  connA = await addConnection(brandA)
  connB = await addConnection(brandB)
}, 120_000)
afterAll(async () => {
  await pool?.end()
  await db?.drop()
})

describe('the token store', () => {
  const store = createTokenStore(master)

  it('saves and reads back a token set, creating the brand data key on first use', async () => {
    await withBrand(pool, brandA, (c) => store.save(c, brandA, connA, TOKENS))
    const back = await withBrand(pool, brandA, (c) => store.read(c, brandA, connA))
    expect(back).toEqual(TOKENS)
    const keys = await db.admin.query('select count(*)::int as n from secrets.data_key where brand_id = $1', [
      brandA,
    ])
    expect(keys.rows[0].n).toBe(1)
    await withBrand(pool, brandA, (c) =>
      store.save(c, brandA, connA, { ...TOKENS, accessToken: 'second-access' }),
    )
    expect(
      (await db.admin.query('select count(*)::int as n from secrets.data_key where brand_id = $1', [brandA]))
        .rows[0].n,
    ).toBe(1)
  })

  it('holds no plaintext token in the database, read as the owner', async () => {
    await withBrand(pool, brandB, (c) => store.save(c, brandB, connB, TOKENS))
    const rows = await db.admin.query(
      `select ciphertext, nonce from secrets.connection_token
       union all select wrapped_key, wrapped_key from secrets.data_key
       union all select verifier_ct, verifier_ct from secrets.connect_attempt`,
    )
    for (const row of rows.rows) {
      for (const text of [TOKENS.accessToken, TOKENS.refreshToken])
        expect((row.ciphertext as Buffer).includes(Buffer.from(text))).toBe(false)
    }
    const dump = await db.admin.query('select * from secrets.connection_token')
    expect(JSON.stringify(dump.rows)).not.toContain(TOKENS.accessToken)
  })

  it("does not read another brand's tokens, and a moved row no longer decrypts", async () => {
    expect(await withBrand(pool, brandB, (c) => store.read(c, brandB, connA))).toBeNull()
    // The row of A's connection copied under B's connection id is refused: the connection is bound in.
    const a = await db.admin.query(
      'select ciphertext, nonce from secrets.connection_token where connection_id = $1',
      [connA],
    )
    await db.admin.query(
      'update secrets.connection_token set ciphertext = $2, nonce = $3 where connection_id = $1',
      [connB, a.rows[0].ciphertext, a.rows[0].nonce],
    )
    await expect(withBrand(pool, brandB, (c) => store.read(c, brandB, connB))).rejects.toThrow(
      'not decryptable',
    )
    await withBrand(pool, brandB, (c) => store.save(c, brandB, connB, TOKENS))
  })

  it('deletes tokens', async () => {
    await withBrand(pool, brandB, (c) => store.remove(c, brandB, connB))
    expect(await withBrand(pool, brandB, (c) => store.read(c, brandB, connB))).toBeNull()
    await withBrand(pool, brandB, (c) => store.save(c, brandB, connB, TOKENS))
  })

  it('keeps every token readable under a new master key after a rewrap, and unreadable under the old one', async () => {
    const newMaster = randomBytes(32)
    const done = await rewrapAll(pool, [brandA, brandB], master, newMaster)
    expect(done).toBe(2)
    const fresh = createTokenStore(newMaster)
    expect(await withBrand(pool, brandA, (c) => fresh.read(c, brandA, connA))).toMatchObject({
      refreshToken: TOKENS.refreshToken,
    })
    expect(await withBrand(pool, brandB, (c) => fresh.read(c, brandB, connB))).toEqual(TOKENS)
    await expect(withBrand(pool, brandA, (c) => store.read(c, brandA, connA))).rejects.toThrow(
      'not decryptable',
    )
    const wrapped = (
      await db.admin.query('select wrapped_key, key_version from secrets.data_key where brand_id = $1', [
        brandA,
      ])
    ).rows[0]
    expect(wrapped.key_version).toBe(2)
    expect(() => unwrapDataKey(master, wrapped.wrapped_key)).toThrow()
  })
})
