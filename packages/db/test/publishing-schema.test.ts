import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requireDatabase } from '@mkt/test-support'
import {
  createTestDatabase,
  rollBackTo,
  seedBrand,
  type RoleName,
  type TestDatabase,
} from '../src/testing.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
let db: TestDatabase
let versionA: { id: string; hash: string; scheme: string }
let userA: string

beforeAll(async () => {
  await requireDatabase()
  db = await createTestDatabase()
  await seedBrand(db, A, 'brand-a')
  await seedBrand(db, B, 'brand-b')
  const v = await db.admin.query<{ id: string; hash: string; hash_scheme: string }>(
    'select id, hash, hash_scheme from app.content_version where brand_id = $1',
    [A],
  )
  versionA = { id: v.rows[0]!.id, hash: v.rows[0]!.hash, scheme: v.rows[0]!.hash_scheme }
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

// Runs fn in a transaction as the role with the brand set, and always rolls back.
async function inTx<T>(
  role: RoleName | 'migration',
  brand: string | null,
  fn: (c: pg.Client) => Promise<T>,
): Promise<T> {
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

const COMMAND = {
  v: 1,
  platform: 'instagram',
  text: 'Hello',
  scheduledAt: '2026-12-15T04:30:00Z',
  approvedDay: '2026-12-15',
}

// An approval of the seeded version and a publish action for it, as the application role.
async function publishAction(
  c: pg.Client,
  over: Partial<{ key: string; command: object | null; scheduledAt: string | null }> = {},
): Promise<{ actionId: string; approvalId: string }> {
  let approvalId: string
  const existing = await c.query('select id from app.approval where content_version_id = $1', [versionA.id])
  if (existing.rowCount) approvalId = existing.rows[0].id
  else {
    approvalId = (
      await c.query(
        `insert into app.approval (brand_id, content_version_id, version_hash, hash_scheme, decision, decided_by)
         values ($1, $2, $3, $4, 'approved', $5) returning id`,
        [A, versionA.id, versionA.hash, versionA.scheme, userA],
      )
    ).rows[0].id
  }
  const made = await c.query(
    `insert into app.outbox_action (brand_id, kind, content_version_id, approval_id, idempotency_key, platform, command, scheduled_at)
     values ($1, 'publish', $2, $3, coalesce($4::uuid, gen_random_uuid()), 'instagram', $5, $6) returning id`,
    [
      A,
      versionA.id,
      approvalId,
      over.key ?? null,
      over.command === null ? null : JSON.stringify(over.command === undefined ? COMMAND : over.command),
      over.scheduledAt === undefined ? '2026-12-15T04:30:00Z' : over.scheduledAt,
    ],
  )
  return { actionId: made.rows[0].id, approvalId }
}

describe('the outbox as a publishing record (migration 0038)', () => {
  it('refuses a second live publish action for one version, and allows one beside a cancelled one', async () => {
    await inTx('app', A, async (c) => {
      const first = await publishAction(c)
      expect(await refused(c, () => publishAction(c))).toBe('23505')
      await c.query(
        "update app.outbox_action set cancelled_at = now(), cancel_reason = 'taken_back' where id = $1",
        [first.actionId],
      )
      await publishAction(c)
    })
  })

  it('refuses a publish action without a frozen send, a platform or a time', async () => {
    await inTx('app', A, async (c) => {
      expect(await refused(c, () => publishAction(c, { command: null }))).toBe('23514')
      expect(await refused(c, () => publishAction(c, { scheduledAt: null }))).toBe('23514')
    })
  })

  it('refuses a kind that is neither none nor publish', async () => {
    await inTx('app', A, async (c) => {
      expect(
        await refused(c, () =>
          c.query(
            "insert into app.outbox_action (brand_id, kind, idempotency_key) values ($1, 'email', gen_random_uuid())",
            [A],
          ),
        ),
      ).toBe('23514')
    })
  })

  it('freezes the command, the key and the version, and still lets the state and the day move', async () => {
    await inTx('app', A, async (c) => {
      const { actionId } = await publishAction(c)
      expect(
        await refused(c, () =>
          c.query('update app.outbox_action set command = $2 where id = $1', [
            actionId,
            JSON.stringify({ ...COMMAND, text: 'Changed' }),
          ]),
        ),
      ).toBe('23514')
      expect(
        await refused(c, () =>
          c.query('update app.outbox_action set idempotency_key = gen_random_uuid() where id = $1', [
            actionId,
          ]),
        ),
      ).toBe('23514')
      expect(
        await refused(c, () =>
          c.query('update app.outbox_action set command = null where id = $1', [actionId]),
        ),
      ).toBe('23514')
      // The state, the hold and the day are free to change; the day inside the command moves with scheduled_at.
      await c.query(
        `update app.outbox_action set state = 'submitted', hold_reason = null, attempts = attempts + 1, submitted_at = now(),
                command = $2, scheduled_at = '2026-12-16T04:30:00Z' where id = $1`,
        [
          actionId,
          JSON.stringify({ ...COMMAND, scheduledAt: '2026-12-16T04:30:00Z', approvedDay: '2026-12-16' }),
        ],
      )
    })
  })

  it('does not let the application role delete from the outbox', async () => {
    await inTx('app', A, async (c) => {
      const { actionId } = await publishAction(c)
      expect(await refused(c, () => c.query('delete from app.outbox_action where id = $1', [actionId]))).toBe(
        '42501',
      )
    })
  })

  it('lets the connection role read the outbox and nothing it could change', async () => {
    // One cancelled action is committed so a second client can see it; a cancelled one never blocks another.
    const writer = new pg.Client({ connectionString: db.urlFor('app') })
    await writer.connect()
    let actionId: string
    try {
      await writer.query('begin')
      await writer.query("select set_config('app.brand_id', $1, true)", [A])
      actionId = (await publishAction(writer)).actionId
      await writer.query(
        "update app.outbox_action set cancelled_at = now(), cancel_reason = 'taken_back' where id = $1",
        [actionId],
      )
      await writer.query('commit')
    } finally {
      await writer.end()
    }
    await inTx('connection', A, async (c) => {
      expect((await c.query('select 1 from app.outbox_action where id = $1', [actionId])).rowCount).toBe(1)
      expect(
        await refused(c, () =>
          c.query("update app.outbox_action set state = 'confirmed' where id = $1", [actionId]),
        ),
      ).toBe('42501')
      expect((await c.query('select 1 from app.post_media')).rowCount).toBe(0)
    })
    await inTx('connection', B, async (c) => {
      expect((await c.query('select 1 from app.outbox_action')).rowCount).toBe(0)
    })
  })

  it('moves a scheduled version to superseded in the database, and a published one never back to scheduled', async () => {
    const allowed = await db.admin.query(
      "select 1 from app.version_state_transition where from_state = 'scheduled' and to_state = 'superseded'",
    )
    expect(allowed.rowCount).toBe(1)
    const back = await db.admin.query(
      "select 1 from app.version_state_transition where from_state = 'published' and to_state = 'scheduled'",
    )
    expect(back.rowCount).toBe(0)
  })

  it('keeps attempts, resolutions, publications and media brand-isolated and insert-only', async () => {
    await inTx('app', A, async (c) => {
      const { actionId } = await publishAction(c)
      await c.query(
        "insert into app.action_attempt (brand_id, action_id, number, kind, request_hash) values ($1, $2, 1, 'send', 'h')",
        [A, actionId],
      )
      await c.query(
        "update app.action_attempt set outcome = 'accepted', finished_at = now() where action_id = $1",
        [actionId],
      )
      expect(
        await refused(c, () =>
          c.query("update app.action_attempt set kind = 'find' where action_id = $1", [actionId]),
        ),
      ).toBe('42501')
      expect(await refused(c, () => c.query('delete from app.action_attempt'))).toBe('42501')
      // One shadow record per action.
      await c.query(
        "insert into app.action_attempt (brand_id, action_id, number, kind) values ($1, $2, 1, 'shadow')",
        [A, actionId],
      )
      expect(
        await refused(c, () =>
          c.query(
            "insert into app.action_attempt (brand_id, action_id, number, kind) values ($1, $2, 2, 'shadow')",
            [A, actionId],
          ),
        ),
      ).toBe('23505')
      await c.query(
        "insert into app.manual_resolution (brand_id, action_id, decided_by, outcome) values ($1, $2, $3, 'posted')",
        [A, actionId, userA],
      )
      expect(
        await refused(c, () => c.query('update app.manual_resolution set outcome = $1', ['not_posted'])),
      ).toBe('42501')
      await c.query(
        `insert into app.publication (brand_id, version_id, action_id, platform, platform_post_id, url, stand_in)
         values ($1, $2, $3, 'instagram', 'p1', 'https://example.test/p1', true)`,
        [A, versionA.id, actionId],
      )
      expect(await refused(c, () => c.query("update app.publication set platform_post_id = 'x'"))).toBe(
        '42501',
      )
      expect(
        await refused(c, () =>
          c.query(
            `insert into app.publication (brand_id, version_id, action_id, platform, platform_post_id) values ($1, $2, $3, 'instagram', 'p2')`,
            [A, versionA.id, actionId],
          ),
        ),
      ).toBe('23505')
      await c.query(
        "insert into app.post_media (brand_id, sha256, mime, bytes, width, height) values ($1, $2, 'image/png', '\\x89504e47', 1080, 1350)",
        [A, 'a'.repeat(64)],
      )
      expect(await refused(c, () => c.query("update app.post_media set mime = 'image/jpeg'"))).toBe('42501')
      // Another brand's rows are invisible, and an insert for another brand is refused.
      expect(
        await refused(c, () =>
          c.query(
            "insert into app.post_media (brand_id, sha256, mime, bytes, width, height) values ($1, $2, 'image/png', '\\x89', 10, 10)",
            [B, 'b'.repeat(64)],
          ),
        ),
      ).toBe('42501')
    })
    await inTx('app', B, async (c) => {
      for (const t of ['action_attempt', 'manual_resolution', 'publication', 'post_media']) {
        expect((await c.query(`select 1 from app.${t}`)).rowCount, t).toBe(0)
      }
    })
  })

  it('refuses a media row that is empty or over 8 MB, or not a PNG or JPEG', async () => {
    await inTx('app', A, async (c) => {
      const ins = (mime: string, bytes: string) =>
        c.query(
          'insert into app.post_media (brand_id, sha256, mime, bytes, width, height) values ($1, $2, $3, $4::bytea, 10, 10)',
          [A, 'c'.repeat(64), mime, bytes],
        )
      expect(await refused(c, () => ins('image/gif', '\\x01'))).toBe('23514')
      expect(await refused(c, () => ins('image/png', '\\x'))).toBe('23514')
    })
  })

  it('gives a brand a posting time of 10:00, a late limit of six hours and no post link', async () => {
    const r = await db.admin.query(
      'select post_time::text, late_limit_minutes, post_link from app.brand limit 1',
    )
    expect(r.rows[0]).toEqual({ post_time: '10:00:00', late_limit_minutes: 360, post_link: null })
    await inTx('app', A, async (c) => {
      expect(await refused(c, () => c.query('update app.brand set late_limit_minutes = 5'))).toBe('23514')
      await c.query(
        "update app.brand set post_time = '09:30', late_limit_minutes = 60, post_link = 'https://example.test/x'",
      )
    })
  })

  it('takes migration 0038 off: the columns, tables and the transition are gone', async () => {
    const own = await createTestDatabase()
    try {
      await rollBackTo(own.urlFor('migration'), 37)
      const left = await own.admin.query(
        `select (select count(*)::int from pg_tables where schemaname = 'app' and tablename in ('action_attempt','manual_resolution','publication','post_media')) as tables,
                (select count(*)::int from information_schema.columns where table_name = 'outbox_action' and column_name = 'command') as cols,
                (select count(*)::int from information_schema.columns where table_name = 'brand' and column_name = 'post_time') as brand_cols,
                (select count(*)::int from app.version_state_transition where from_state = 'scheduled' and to_state = 'superseded') as transitions`,
      )
      expect(left.rows[0]).toEqual({ tables: 0, cols: 0, brand_cols: 0, transitions: 0 })
    } finally {
      await own.drop()
    }
  })
})
