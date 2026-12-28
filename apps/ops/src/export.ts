import { parseArgs } from 'node:util'
import pg from 'pg'
import { ERASE_TABLES, KEPT_TABLES, Refused } from './erase.ts'

export { Refused }

// `export-brand --brand <slug> --by <owner email>`: writes a tar of one business's data to standard output, as the
// pages promise ("ask us for a copy"). data/<table>.json holds the records, data/people.json who has a login, and
// files/ the pictures, videos and documents. It changes nothing except to note in the audit record that it was done.

// The platform's own working records: how jobs ran and what they cost, one-time links and tokens, checks of the
// agents themselves and internal messages. Nothing here is the business's own content.
export const NOT_EXPORTED = [
  'app.evaluation_result',
  'app.evaluation_case',
  'app.popup_ack',
  'app.approval_invalidation',
  'app.outbox_action',
  'app.approval_request',
  'app.content_version_state_change',
  'app.photo_import',
  'app.brand_image_host',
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
  'app.account_link',
  'app.cap_suggestion',
  'app.spend_alert',
  'app.invite',
  'app.membership',
]

export const EXPORT_TABLES = [...ERASE_TABLES, ...KEPT_TABLES].filter((t) => !NOT_EXPORTED.includes(t))

export interface ExportInput {
  adminUrl: string
  slug: string
  byEmail: string
  write: (chunk: Buffer) => Promise<void>
}

function extensionOf(bytes: Buffer): string {
  const head = bytes.subarray(0, 12)
  if (head.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (head.subarray(0, 2).toString('hex') === 'ffd8') return 'jpg'
  if (head.subarray(0, 4).toString() === 'RIFF' && head.subarray(8, 12).toString() === 'WEBP') return 'webp'
  if (head.subarray(4, 8).toString() === 'ftyp') return 'mp4'
  if (head.subarray(0, 4).toString() === '%PDF') return 'pdf'
  return 'bin'
}

// One file of a tar (ustar): a 512-byte header, then the bytes padded to 512.
async function addFile(write: ExportInput['write'], name: string, bytes: Buffer): Promise<void> {
  const header = Buffer.alloc(512)
  const octal = (value: number, width: number): string => `${value.toString(8).padStart(width - 1, '0')}\0`
  header.write(name, 0, 100)
  header.write(octal(0o644, 8), 100)
  header.write(octal(0, 8), 108)
  header.write(octal(0, 8), 116)
  header.write(octal(bytes.length, 12), 124)
  header.write(octal(Math.floor(Date.now() / 1000), 12), 136)
  header.write(' '.repeat(8), 148)
  header.write('0', 156)
  header.write('ustar\x0000', 257)
  const sum = header.reduce((total, byte) => total + byte, 0)
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  await write(header)
  await write(bytes)
  const over = bytes.length % 512
  if (over) await write(Buffer.alloc(512 - over))
}

const json = (value: unknown): Buffer => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)

export async function exportBrand(input: ExportInput): Promise<{ records: number; files: number }> {
  const client = new pg.Client({ connectionString: input.adminUrl })
  try {
    await client.connect()
    // One moment's view of the whole business.
    await client.query('begin isolation level repeatable read')
    const owner = await client.query<{ id: string }>(
      `select u.id from auth."user" u join app.platform_owner o on o.user_id = u.id
        where lower(u.email) = lower($1)`,
      [input.byEmail],
    )
    const ownerId = owner.rows[0]?.id
    if (!ownerId) throw new Refused('that email is not a platform owner; use the owner sign-in email (--by)')
    const found = await client.query<{ id: string; kind: string }>(
      'select id, kind from app.brand where slug = $1',
      [input.slug],
    )
    const brand = found.rows[0]
    if (!brand) throw new Refused(`no business has the address name "${input.slug}"`)
    if (brand.kind !== 'customer') throw new Refused('only a customer business can be copied')
    await client.query(`select set_config('app.brand_id', $1, true)`, [brand.id])

    let records = 0
    let files = 0
    for (const table of ['app.brand', ...EXPORT_TABLES]) {
      const column = table === 'app.brand' ? 'id' : 'brand_id'
      // A row at a time: files can be large.
      const ids = await client.query<{ at: string }>(
        `select ctid::text as at from ${table} where ${column} = $1 order by ctid`,
        [brand.id],
      )
      if (ids.rows.length === 0) continue
      const out: Record<string, unknown>[] = []
      for (const { at } of ids.rows) {
        const one = await client.query<Record<string, unknown>>(
          `select * from ${table} where ctid = $1::tid`,
          [at],
        )
        const row = one.rows[0]!
        for (const [key, value] of Object.entries(row)) {
          if (!Buffer.isBuffer(value)) continue
          const name = `files/${table}/${String(row['id'] ?? records)}-${key}.${extensionOf(value)}`
          await addFile(input.write, name, value)
          row[key] = name
          files += 1
        }
        out.push(row)
        records += 1
      }
      await addFile(input.write, `data/${table}.json`, json(out))
    }
    const people = await client.query(
      `select u.name, u.email, m.role, m.created_at from app.membership m join auth."user" u on u.id = m.user_id
        where m.brand_id = $1 order by u.email`,
      [brand.id],
    )
    await addFile(input.write, 'data/people.json', json(people.rows))
    await input.write(Buffer.alloc(1024))
    await client.query('commit')
    await client.query(
      `select audit.append($1, 'user'::app.actor_kind, $2::uuid, 'brand.exported', 'success', $3, $4::jsonb)`,
      [brand.id, ownerId, brand.id, JSON.stringify({ records, files })],
    )
    return { records, files }
  } finally {
    await client.end()
  }
}

export async function exportFromEnv(
  env: Record<string, string | undefined>,
  args: string[],
): Promise<number> {
  const usage = 'usage: export-brand --brand <address name> --by <owner email> > copy.tar'
  let values: { brand?: string; by?: string }
  try {
    values = parseArgs({
      args,
      options: { brand: { type: 'string' }, by: { type: 'string' } },
      strict: true,
    }).values
  } catch {
    console.error(usage)
    return 2
  }
  const { brand, by } = values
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
    const done = await exportBrand({
      adminUrl,
      slug: brand,
      byEmail: by,
      write: (chunk) =>
        new Promise((resolve, reject) => {
          process.stdout.write(chunk, (error) => (error ? reject(error) : resolve()))
        }),
    })
    // Standard output is the tar itself, so the summary goes to the error stream.
    console.error(JSON.stringify({ event: 'brand_exported', ...done }))
    return 0
  } catch (error) {
    if (error instanceof Refused) {
      console.error(error.message)
      return 2
    }
    const code = (error as { code?: string }).code
    console.error(`export failed (${code ?? (error instanceof Error ? error.name : 'error')})`)
    return 3
  }
}
