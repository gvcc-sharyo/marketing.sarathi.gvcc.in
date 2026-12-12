import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import {
  createTestDatabase,
  seedBrand,
  type RoleName,
  type TestDatabase,
  rollBackTo,
} from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
let db: TestDatabase

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  await seedBrand(db, A, 'brand-a')
  await seedBrand(db, B, 'brand-b')
  await seedBrand(db, C, 'brand-c')
})
afterAll(async () => {
  await db?.drop()
})

const code = async (run: () => Promise<unknown>): Promise<string | null> =>
  run().then(
    () => null,
    (e: { code?: string }) => e.code ?? 'no_code',
  )

async function inTx<T>(role: RoleName, brand: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: db.urlFor(role) })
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

// A statement that must be refused, inside a savepoint so the transaction goes on.
async function refused(c: pg.Client, run: () => Promise<unknown>): Promise<string | null> {
  await c.query('savepoint refusal')
  const got = await code(run)
  await c.query('rollback to savepoint refusal')
  return got
}

// Inserts a connection the way the connection service does.
const connection = (
  c: pg.Client,
  brand: string,
  over: Partial<{ platform: string; mode: string; status: string }> = {},
) =>
  c.query(
    `insert into app.connection (brand_id, platform, mode, account_id, account_name, scopes, status, expires_at)
     values ($1, $2, $3, 'acct-1', 'Aztek Films', array['publish'], $4, now() + interval '30 days') returning id`,
    [brand, over.platform ?? 'instagram', over.mode ?? 'standin', over.status ?? 'connected'],
  )

describe('connections and the secrets schema (migration 0037)', () => {
  it('hides another brand’s connection from the application role', async () => {
    await inTx('connection', A, (c) => connection(c, A))
    const own = new pg.Client({ connectionString: db.urlFor('migration') })
    await own.connect()
    try {
      await own.query('begin')
      await own.query("select set_config('app.brand_id', $1, true)", [A])
      await connection(own, A)
      await own.query("select set_config('app.brand_id', $1, true)", [B])
      await connection(own, B, { platform: 'facebook' })
      await own.query('commit')
    } finally {
      await own.end()
    }
    await inTx('app', A, async (c) => {
      const r = await c.query('select brand_id, platform from app.connection')
      expect(r.rows).toEqual([{ brand_id: A, platform: 'instagram' }])
    })
    await inTx('app', null, async (c) => {
      expect((await c.query('select 1 from app.connection')).rowCount).toBe(0)
    })
  })

  it('gives no other run-time role any read of the secrets tables', async () => {
    for (const role of ['app', 'queue', 'readonly', 'owner_view', 'audit_writer'] as const) {
      for (const table of ['connection_token', 'data_key', 'connect_attempt']) {
        const got = await inTx(role, A, (c) => code(() => c.query(`select 1 from secrets.${table} limit 1`)))
        expect(got, `${role} on ${table}`).toBe('42501')
      }
    }
  })

  it('lets the connection role keep tokens for its own brand and no other', async () => {
    const userId = (await db.admin.query('select id from auth."user" limit 1')).rows[0].id as string
    await inTx('connection', C, async (c) => {
      const made = await connection(c, C, { platform: 'linkedin' })
      await c.query(
        `insert into secrets.data_key (brand_id, wrapped_key, key_version) values ($1, '\\x01', 1)`,
        [C],
      )
      await c.query(
        `insert into secrets.connection_token (connection_id, brand_id, ciphertext, nonce, key_version)
         values ($1, $2, '\\x0102', '\\x03', 1)`,
        [made.rows[0].id, C],
      )
      expect((await c.query('select 1 from secrets.connection_token')).rowCount).toBe(1)
      // Another brand's row cannot be written under this brand.
      expect(
        await refused(c, () =>
          c.query(
            `insert into secrets.data_key (brand_id, wrapped_key, key_version) values ($1, '\\x01', 1)`,
            [B],
          ),
        ),
      ).toBe('42501')
      await c.query(
        `insert into secrets.connect_attempt (state_hash, brand_id, user_id, platform, verifier_ct, expires_at)
         values ('\\x0a', $1, $2, 'linkedin', '\\x0b', now() + interval '10 minutes')`,
        [C, userId],
      )
    })
    // With no brand set it sees nothing.
    await inTx('connection', null, async (c) => {
      expect((await c.query('select 1 from secrets.data_key')).rowCount).toBe(0)
    })
  })

  it('refuses the connection role the content, approval and fact tables', async () => {
    for (const table of ['content_version', 'approval', 'verified_fact', 'content_item', 'brand']) {
      const got = await inTx('connection', A, (c) =>
        code(() => c.query(`select 1 from app.${table} limit 1`)),
      )
      expect(got, table).toBe('42501')
    }
  })

  it('allows one live connection per brand and platform, and a revoked one beside a new one', async () => {
    await inTx('connection', A, async (c) => {
      await connection(c, A, { platform: 'facebook' })
      await c.query('savepoint s')
      expect(await code(() => connection(c, A, { platform: 'facebook', status: 'needs_reconnect' }))).toBe(
        '23505',
      )
      await c.query('rollback to savepoint s')
      await c.query("update app.connection set status = 'revoked' where platform = 'facebook'")
      await connection(c, A, { platform: 'facebook' })
      expect((await c.query("select 1 from app.connection where platform = 'facebook'")).rowCount).toBe(2)
    })
  })

  it('refuses a bad status, platform or mode', async () => {
    await inTx('connection', A, async (c) => {
      for (const over of [{ status: 'broken' }, { platform: 'myspace' }, { mode: 'fake' }]) {
        await c.query('savepoint s')
        expect(await code(() => connection(c, A, over))).toBe('23514')
        await c.query('rollback to savepoint s')
      }
    })
  })

  it('lets the application role read connections and change only their state', async () => {
    const own = new pg.Client({ connectionString: db.urlFor('migration') })
    await own.connect()
    let id: string
    try {
      await own.query('begin')
      await own.query("select set_config('app.brand_id', $1, true)", [C])
      id = (await connection(own, C, { platform: 'youtube' })).rows[0].id
      await own.query('commit')
    } finally {
      await own.end()
    }
    await inTx('app', C, async (c) => {
      await c.query('update app.connection set live = true, updated_at = now() where id = $1', [id])
      expect(
        await refused(c, () => c.query("update app.connection set account_name = 'x' where id = $1", [id])),
      ).toBe('42501')
      expect(await refused(c, () => connection(c, C, { platform: 'instagram' }))).toBe('42501')
      expect(await refused(c, () => c.query('delete from app.connection'))).toBe('42501')
    })
  })

  it('defaults a connection to not live', async () => {
    await inTx('connection', C, async (c) => {
      const made = await connection(c, C, { platform: 'instagram', status: 'needs_reconnect' })
      const r = await c.query('select live from app.connection where id = $1', [made.rows[0].id])
      expect(r.rows[0].live).toBe(false)
    })
  })

  it('names brands with a refresh due through a function only the connection role may run', async () => {
    await inTx('connection', A, async (c) => {
      await c.query(
        `insert into app.connection (brand_id, platform, mode, account_id, account_name, scopes, status, expires_at, refresh_after)
         values ($1, 'linkedin', 'real', 'a', 'n', array['publish'], 'connected', now() + interval '1 day', now() - interval '1 hour')`,
        [A],
      )
      const r = await c.query('select * from app.brands_with_connection_refresh_due()')
      expect(r.rows.map((x) => x.brands_with_connection_refresh_due)).toContain(A)
    })
    expect(
      await inTx('app', A, (c) =>
        code(() => c.query('select * from app.brands_with_connection_refresh_due()')),
      ),
    ).toBe('42501')
  })

  it('takes migration 0037 off: the secrets schema and the connection table are gone, the role stays', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 36)
      const left = await own.admin.query(
        `select (select count(*)::int from pg_namespace where nspname = 'secrets') as schemas,
                (select count(*)::int from pg_tables where schemaname = 'app' and tablename = 'connection') as tables,
                (select count(*)::int from pg_roles where rolname = 'mkt_connection') as roles`,
      )
      expect(left.rows[0]).toEqual({ schemas: 0, tables: 0, roles: 1 })
    } finally {
      await own.drop()
    }
  })
})
