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
  // Page-by-page pieces of a document that is already copied whole.
  'app.brand_document_part',
  'app.photo_import',
  'app.brand_image_host',
  'app.cost_ledger',
  'app.model_call',
  'app.job_attempt',
  'app.job_control',
  'app.job_input',
  'app.run',
  'app.notification',
  'app.alert',
  'app.kill_switch',
  'app.spend_alert',
  'app.invite',
  'app.membership',
]

// Columns a customer is not given: internal keys and errors, writers' rejected drafts, and the second AI engine's
// answers, which are not shown to customers. A test fails when a copied table gains a column nobody has looked at.
export const OMITTED_COLUMNS: Record<string, string[]> = {
  'app.brand': ['shadow_mode', 'schedule_key'],
  'app.asset': ['storage_key'],
  'app.content_plan_slot': ['drafts', 'job_id', 'attempt'],
  'app.estimate': ['make_error'],
  'app.onboarding': ['research_run_id'],
  'app.site_report': ['engines', 'run_id'],
}

// A post's record of how it was made holds the writers' other drafts and notes; only these parts are the
// customer's. An older post carries its picture here too.
export function trimProvenance(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null
  const kept = ['source', 'pictureSha256', 'visual_svg']
  return Object.fromEntries(Object.entries(value).filter(([key]) => kept.includes(key)))
}

export const EXPORT_TABLES = [...ERASE_TABLES, ...KEPT_TABLES].filter((t) => !NOT_EXPORTED.includes(t))

export interface ExportInput {
  adminUrl: string
  slug: string
  byEmail: string
  write: (chunk: Buffer) => Promise<void>
}

const BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
}

// The stored type where the row names one, else what the first bytes say.
function extensionOf(type: unknown, head: Buffer): string {
  if (typeof type === 'string' && BY_TYPE[type]) return BY_TYPE[type]
  if (head.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (head.subarray(0, 2).toString('hex') === 'ffd8') return 'jpg'
  if (head.subarray(0, 4).toString() === '%PDF') return 'pdf'
  return 'bin'
}

type Write = ExportInput['write']

// One file of a tar (ustar): a 512-byte header, then the bytes padded to 512. `body` writes exactly `size` bytes.
async function addFile(write: Write, name: string, size: number, body: () => Promise<void>): Promise<void> {
  if (Buffer.byteLength(name) > 100) throw new Error('file name too long')
  const header = Buffer.alloc(512)
  const octal = (value: number, width: number): string => `${value.toString(8).padStart(width - 1, '0')}\0`
  header.write(name, 0, 100)
  header.write(octal(0o644, 8), 100)
  header.write(octal(0, 8), 108)
  header.write(octal(0, 8), 116)
  header.write(octal(size, 12), 124)
  header.write(octal(Math.floor(Date.now() / 1000), 12), 136)
  header.write(' '.repeat(8), 148)
  header.write('0', 156)
  header.write('ustar\x0000', 257)
  const sum = header.reduce((total, byte) => total + byte, 0)
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  await write(header)
  await body()
  if (size % 512) await write(Buffer.alloc(512 - (size % 512)))
}

const addBuffer = (write: Write, name: string, bytes: Buffer): Promise<void> =>
  addFile(write, name, bytes.length, () => write(bytes))

const addJson = (write: Write, name: string, value: unknown): Promise<void> =>
  addBuffer(write, name, Buffer.from(`${JSON.stringify(value, null, 2)}\n`))

// How much of a stored file is in memory at once: a video can be 100 MB, more than this command's container holds
// once the database has sent it as text.
const PIECE = 2 * 1024 * 1024

// Writes the stored bytes of one column of one row as a file, a piece at a time, and returns its name.
async function addStored(
  client: pg.Client,
  write: Write,
  table: string,
  at: string,
  column: string,
  row: Record<string, unknown>,
): Promise<string> {
  const found = await client.query<{ size: number; head: Buffer }>(
    `select octet_length("${column}") as size, substring("${column}" from 1 for 12) as head
       from ${table} where ctid = $1::tid`,
    [at],
  )
  const { size, head } = found.rows[0]!
  const key = String(row['id'] ?? row['sha256'])
  const name = `files/${table}/${key}-${column}.${extensionOf(row['media_type'] ?? row['mime'], head)}`
  await addFile(write, name, size, async () => {
    for (let from = 1; from <= size; from += PIECE) {
      const part = await client.query<{ piece: Buffer }>(
        `select substring("${column}" from $2::int for $3::int) as piece from ${table} where ctid = $1::tid`,
        [at, from, PIECE],
      )
      await write(part.rows[0]!.piece)
    }
  })
  return name
}

async function exportTable(
  client: pg.Client,
  write: Write,
  table: string,
  brandId: string,
): Promise<{ records: number; files: number }> {
  const column = table === 'app.brand' ? 'id' : 'brand_id'
  const ids = await client.query<{ at: string }>(
    `select ctid::text as at from ${table} where ${column} = $1 order by ctid`,
    [brandId],
  )
  if (ids.rows.length === 0) return { records: 0, files: 0 }
  const columns = await client.query<{ name: string; type: string }>(
    `select column_name as name, data_type as type from information_schema.columns
      where table_schema = 'app' and table_name = $1 order by ordinal_position`,
    [table.slice('app.'.length)],
  )
  const omitted = OMITTED_COLUMNS[table] ?? []
  const wanted = columns.rows.filter((c) => !omitted.includes(c.name))
  const stored = wanted.filter((c) => c.type === 'bytea').map((c) => c.name)
  const plain = wanted.filter((c) => c.type !== 'bytea').map((c) => `"${c.name}"`)
  const out: Record<string, unknown>[] = []
  let files = 0
  // A row at a time: pictures and videos can be large.
  for (const { at } of ids.rows) {
    const one = await client.query<Record<string, unknown>>(
      `select ${plain.join(', ')} from ${table} where ctid = $1::tid`,
      [at],
    )
    const row = one.rows[0]!
    for (const name of stored) {
      row[name] = await addStored(client, write, table, at, name, row)
      files += 1
    }
    if (table === 'app.post_picture') {
      const name = `files/${table}/${String(row['sha256'])}-svg.svg`
      await addBuffer(write, name, Buffer.from(String(row['svg'])))
      row['svg'] = name
      files += 1
    }
    if (table === 'app.content_version') {
      const kept = trimProvenance(row['provenance'])
      if (kept && typeof kept['visual_svg'] === 'string') {
        const name = `files/${table}/${String(row['id'])}-picture.svg`
        await addBuffer(write, name, Buffer.from(kept['visual_svg']))
        kept['visual_svg'] = name
        files += 1
      }
      row['provenance'] = kept
    }
    out.push(row)
  }
  await addJson(write, `data/${table}.json`, out)
  return { records: out.length, files }
}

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
      const done = await exportTable(client, input.write, table, brand.id)
      records += done.records
      files += done.files
    }
    const people = await client.query(
      `select u.name, u.email, m.role, m.created_at from app.membership m join auth."user" u on u.id = m.user_id
        where m.brand_id = $1 order by u.email`,
      [brand.id],
    )
    await addJson(input.write, 'data/people.json', people.rows)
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
