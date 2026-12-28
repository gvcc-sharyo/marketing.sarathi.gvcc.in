import { randomBytes } from 'node:crypto'
import { parseArgs } from 'node:util'
import pg from 'pg'

// `erase-brand --brand <slug> --by <owner email> [--confirm <slug>] [--on-request]`: removes one closed customer
// business's data, as the privacy notice promises. Without --confirm it changes nothing and says what would go.
// Kept: paid orders with their lines and payments (tax law), the audit log (insert only), and the business row
// itself, emptied of its name and website, because the kept orders point at it. Exit codes: 0 done or listed,
// 2 refused (the message says why), 3 unexpected error.
export class Refused extends Error {
  override name = 'Refused'
}

export const KEEP_DAYS = 30

// Kept for paid orders; the unpaid ones go.
export const KEPT_TABLES = ['app.checkout_order', 'app.checkout_order_line', 'app.payment']

// Names the business but holds only scores, hashes and times; released agent versions point at these rows.
export const NOT_ERASED = ['app.evaluation_run']

// Every other table that holds a business. A test fails when a table with a brand_id is in neither list. The order
// does not have to be exact: a table still referenced by another is taken on a later pass.
export const ERASE_TABLES = [
  'app.evaluation_result',
  'app.evaluation_case',
  'app.popup_ack',
  'app.approval_invalidation',
  'app.outbox_action',
  'app.approval',
  'app.approval_request',
  'app.check_result',
  'app.content_version_state_change',
  'app.content_version_state',
  'app.manual_post',
  'app.content_plan_slot',
  'app.content_plan',
  'app.spend_entry',
  'app.estimate',
  'app.idea',
  'app.aeo_batch',
  'app.site_report',
  'app.content_file',
  'app.brand_photo',
  'app.post_video',
  'app.post_picture',
  'app.photo_import',
  'app.brand_image_host',
  'app.content_version',
  'app.content_item',
  'app.answer',
  'app.agent_question',
  'app.question',
  'app.questionnaire',
  'app.safety_rule',
  'app.verified_fact',
  'app.profile_item',
  'app.suggestion',
  'app.research_source',
  'app.brand_document_part',
  'app.brand_document',
  'app.onboarding',
  'app.cost_ledger',
  'app.model_call',
  'app.job_attempt',
  'app.job_control',
  'app.job_input',
  'app.run',
  'app.notification',
  'app.alert',
  'app.kill_switch',
  'app.approval_setting',
  'app.account_link',
  'app.ad_cap',
  'app.cap_suggestion',
  'app.spend_setting',
  'app.spend_alert',
  'app.brand_service',
  'app.asset',
  'app.invite',
  'app.membership',
]

// Evaluation runs name the business under test; the runs stay (released agent versions point at them).
const whereOf = (table: string): string => {
  if (table === 'app.evaluation_result')
    return 'run_id in (select id from app.evaluation_run where subject_brand_id = $1)'
  if (table === 'app.evaluation_case') return 'subject_brand_id = $1'
  return 'brand_id = $1'
}

const UNPAID = `order_id in (select id from app.checkout_order where brand_id = $1 and state <> 'paid')`

export interface EraseInput {
  adminUrl: string
  slug: string
  byEmail: string
  confirm?: string
  onRequest?: boolean
  now?: Date
}
export interface EraseResult {
  erased: boolean
  brandId: string
  // Rows that go, by table.
  rows: Record<string, number>
  // Rows of paid orders that stay, by table.
  kept: Record<string, number>
  // Sign-in accounts that go: people who belong to no other business and do not run the platform.
  accounts: string[]
}

async function countOf(client: pg.Client, table: string, where: string, brandId: string): Promise<number> {
  const r = await client.query<{ n: number }>(`select count(*)::int as n from ${table} where ${where}`, [
    brandId,
  ])
  return r.rows[0]!.n
}

// A statement that may be blocked by a row still pointing at it, tried inside a savepoint.
async function attempt(client: pg.Client, sql: string, args: unknown[]): Promise<boolean> {
  await client.query('savepoint step')
  try {
    await client.query(sql, args)
    await client.query('release savepoint step')
    return true
  } catch (error) {
    if ((error as { code?: string }).code !== '23503') throw error
    await client.query('rollback to savepoint step')
    return false
  }
}

export async function eraseBrand(input: EraseInput): Promise<EraseResult> {
  const client = new pg.Client({ connectionString: input.adminUrl })
  try {
    await client.connect()
    await client.query('begin')
    // Rather give up, changing nothing, than hold the running service behind a lock.
    await client.query(`set local lock_timeout = '15s'`)
    const owner = await client.query<{ id: string }>(
      `select u.id from auth."user" u join app.platform_owner o on o.user_id = u.id
        where lower(u.email) = lower($1)`,
      [input.byEmail],
    )
    const ownerId = owner.rows[0]?.id
    if (!ownerId) throw new Refused('that email is not a platform owner; use the owner sign-in email (--by)')

    // Locked, so it cannot be opened again while its data is being removed.
    const found = await client.query<{ id: string; name: string; status: string; kind: string }>(
      'select id, name, status::text as status, kind from app.brand where slug = $1 for update',
      [input.slug],
    )
    const brand = found.rows[0]
    if (!brand) throw new Refused(`no business has the address name "${input.slug}"`)
    if (brand.kind !== 'customer') throw new Refused('only a customer business can be erased')
    if (brand.status !== 'closed')
      throw new Refused(`the business is ${brand.status}; only a closed business can be erased`)
    // Row security applies to a table's owner as well as to the app: set the business for those cases.
    await client.query(`select set_config('app.brand_id', $1, true)`, [brand.id])

    const rows: Record<string, number> = {}
    for (const table of ERASE_TABLES) {
      const n = await countOf(client, table, whereOf(table), brand.id)
      if (n > 0) rows[table] = n
    }
    const kept: Record<string, number> = {}
    for (const table of KEPT_TABLES) {
      const column = table === 'app.checkout_order' ? `state = 'paid'` : `not (${UNPAID})`
      const n = await countOf(client, table, `brand_id = $1 and ${column}`, brand.id)
      if (n > 0) kept[table] = n
    }
    // Everyone this business knows: its members, people removed or handed over earlier, and who ordered or acted.
    // Their accounts are locked first, so one who is joining another business meanwhile is seen as doing so.
    await client.query(
      `select id from auth."user" where id in (
          select user_id from app.membership where brand_id = $1
          union select actor_id from audit.log where brand_id = $1
          union select created_by from app.checkout_order where brand_id = $1
          union select subject::uuid from audit.log
                 where brand_id = $1 and action = 'users.removed' and subject ~ '^[0-9a-f-]{36}$')
        order by id for update`,
      [brand.id],
    )
    const people = await client.query<{ id: string; email: string }>(
      `select u.id, u.email from auth."user" u
        where u.id in (
                select user_id from app.membership where brand_id = $1
                union select actor_id from audit.log where brand_id = $1
                union select created_by from app.checkout_order where brand_id = $1
                union select subject::uuid from audit.log
                       where brand_id = $1 and action = 'users.removed' and subject ~ '^[0-9a-f-]{36}$')
          and not exists (select 1 from app.membership x where x.user_id = u.id and x.brand_id <> $1)
          and not exists (select 1 from app.platform_owner o where o.user_id = u.id)
          and u.email not like 'erased-%@erased.invalid'
        order by u.email`,
      [brand.id],
    )
    const result: EraseResult = {
      erased: false,
      brandId: brand.id,
      rows,
      kept,
      accounts: people.rows.map((p) => p.email),
    }
    if (input.confirm === undefined) {
      await client.query('rollback')
      return result
    }
    if (input.confirm !== input.slug) throw new Refused(`to erase it, pass --confirm ${input.slug}`)

    if (!input.onRequest) {
      const closed = await client.query<{ at: Date }>(
        `select at from audit.log where brand_id = $1 and action = 'brand.closed' and outcome = 'success'
          order by seq desc limit 1`,
        [brand.id],
      )
      const at = closed.rows[0]?.at
      const now = input.now ?? new Date()
      if (!at || now.getTime() - at.getTime() < KEEP_DAYS * 24 * 3600 * 1000) {
        throw new Refused(
          `${KEEP_DAYS} days have not passed since it was closed; pass --on-request only if the customer asked in writing`,
        )
      }
    }
    // Only work a worker is on now. A run waiting for an answer or held by a stop stays open for ever and goes with
    // the rest; an attempt left active by a crashed worker stops counting after an hour.
    const running = await client.query(
      `select 1 from app.job_attempt
        where brand_id = $1 and state = 'active' and started_at > now() - interval '1 hour'`,
      [brand.id],
    )
    if (running.rowCount) throw new Refused('work is still running for this business; try again shortly')

    // A kept invoice falls back to the business name, which is about to go.
    await client.query(
      `update app.checkout_order set invoice_name = coalesce(customer_legal_name, left($2, 200))
        where brand_id = $1 and state = 'paid' and invoice_name is null`,
      [brand.id, brand.name],
    )
    // Two guards protect records while a business is alive. An active photo is retired first; approved content
    // cannot be removed at all, so that guard is off for this transaction only.
    await client.query(
      `update app.brand_photo set status = 'retired' where brand_id = $1 and status = 'active'`,
      [brand.id],
    )
    await client.query('alter table app.content_version disable trigger content_version_no_change')

    await client.query(`delete from app.checkout_order_line where brand_id = $1 and ${UNPAID}`, [brand.id])
    await client.query(`delete from app.checkout_order where brand_id = $1 and state <> 'paid'`, [brand.id])
    let left = [...ERASE_TABLES]
    while (left.length > 0) {
      const blocked: string[] = []
      for (const table of left) {
        if (!(await attempt(client, `delete from ${table} where ${whereOf(table)}`, [brand.id])))
          blocked.push(table)
      }
      if (blocked.length === left.length)
        throw new Error(`rows elsewhere still point at ${blocked.join(', ')}`)
      left = blocked
    }
    // Check the deferred references now, while the guard can still be put back cleanly.
    await client.query('set constraints all immediate')
    await client.query('alter table app.content_version enable trigger content_version_no_change')

    for (const person of people.rows) {
      await client.query('delete from auth.verification where value = $1', [person.id])
      // Sessions, password and second step go with the account. If something kept still points at the person,
      // the row stays but no longer says who they were and nobody can sign in with it.
      if (await attempt(client, 'delete from auth."user" where id = $1', [person.id])) continue
      for (const table of ['auth.session', 'auth.account', 'auth."twoFactor"'])
        await client.query(`delete from ${table} where "userId" = $1`, [person.id])
      await client.query(`update auth."user" set name = 'Erased', email = $2 where id = $1`, [
        person.id,
        `erased-${person.id}@erased.invalid`,
      ])
    }

    await client.query(
      `update app.brand set name = 'Erased business', slug = $2, site_url = null, post_colours = null,
          auto_plan = false, auto_plan_note = null, updated_at = now() where id = $1`,
      [brand.id, `erased-${randomBytes(6).toString('hex')}`],
    )
    await client.query(
      `select audit.append($1, 'system'::app.actor_kind, $2::uuid, 'brand.erased', 'success', $3, $4::jsonb)`,
      [
        brand.id,
        ownerId,
        brand.id,
        JSON.stringify({ rows, kept, accounts: people.rows.length, onRequest: input.onRequest === true }),
      ],
    )
    await client.query('commit')
    return { ...result, erased: true }
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  } finally {
    await client.end().catch(() => undefined)
  }
}

export async function eraseFromEnv(env: Record<string, string | undefined>, args: string[]): Promise<number> {
  const usage =
    'usage: erase-brand --brand <address name> --by <owner email> [--confirm <address name>] [--on-request]'
  let values: { brand?: string; by?: string; confirm?: string; 'on-request'?: boolean }
  try {
    values = parseArgs({
      args,
      options: {
        brand: { type: 'string' },
        by: { type: 'string' },
        confirm: { type: 'string' },
        'on-request': { type: 'boolean' },
      },
      strict: true,
    }).values
  } catch {
    console.error(usage)
    return 2
  }
  const { brand, by, confirm } = values
  if (!brand || !by) {
    console.error(usage)
    return 2
  }
  const adminUrl = env['ADMIN_DATABASE_URL']
  if (!adminUrl || adminUrl.includes('CHANGE_ME')) {
    console.error('ADMIN_DATABASE_URL must be set')
    return 2
  }
  try {
    const out = await eraseBrand({
      adminUrl,
      slug: brand,
      byEmail: by,
      ...(confirm === undefined ? {} : { confirm }),
      onRequest: values['on-request'] === true,
    })
    console.log(JSON.stringify({ event: out.erased ? 'brand_erased' : 'brand_erase_plan', ...out }))
    if (!out.erased) console.log(`Nothing was changed. To erase it, run again with --confirm ${brand}.`)
    return 0
  } catch (error) {
    if (error instanceof Refused) {
      console.error(error.message)
      return 2
    }
    // The database's own words can quote a customer's data, so only its code is shown.
    const code = (error as { code?: string }).code
    console.error(
      `erase failed and nothing was changed (${code ?? (error instanceof Error ? error.name : 'error')})`,
    )
    return 3
  }
}
