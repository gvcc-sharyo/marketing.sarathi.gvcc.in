import { readFileSync, statSync } from 'node:fs'
import { z } from 'zod'

// The connection service's settings (plan task 6). A failure names the variable and never prints a value.
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  // The connection role (mkt_connection): the only role that can read the secrets schema.
  DATABASE_URL: z.url(),
  // The service token the core signs its calls with. Distinct from every secret the core holds.
  CONNECTOR_SECRET: z.string().min(32),
  // A file holding 64 hexadecimal characters (32 bytes), readable by its owner only.
  CONNECTOR_MASTER_KEY_FILE: z.string().min(1),
  PUBLIC_ORIGIN: z.url(),
  ALLOW_STANDIN: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Where the recorded stand-in platform listens (tests and local development only).
  STANDIN_PLATFORM_URL: z.url().optional(),
  PLATFORM_LIVE_INSTAGRAM: z.enum(['0', '1']).default('0'),
  PLATFORM_LIVE_FACEBOOK: z.enum(['0', '1']).default('0'),
  PLATFORM_LIVE_LINKEDIN: z.enum(['0', '1']).default('0'),
})

export interface ConnectorConfig {
  nodeEnv: 'development' | 'test' | 'production'
  port: number
  databaseUrl: string
  connectorSecret: string
  masterKey: Buffer
  publicOrigin: string
  allowStandIn: boolean
  standInUrl?: string
  live: { instagram: boolean; facebook: boolean; linkedin: boolean }
}

const BLANK_IS_UNSET = new Set(['STANDIN_PLATFORM_URL'])

// `otherSecrets` are the secrets of the other services (the core's four): the connector's must differ from all.
export function loadConnectorConfig(
  env: Record<string, string | undefined>,
  otherSecrets: readonly string[] = [],
): ConnectorConfig {
  const picked: Record<string, string> = {}
  for (const key of Object.keys(schema.shape)) {
    const value = env[key]
    if (value !== undefined && !(BLANK_IS_UNSET.has(key) && value === '')) picked[key] = value
  }
  const parsed = schema.safeParse(picked)
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))]
    throw new Error(`Invalid configuration: ${names.join(', ')}`)
  }
  const value = parsed.data
  const refused: string[] = []
  if (value.NODE_ENV === 'production') {
    for (const [key, v] of Object.entries(picked)) if (v.includes('CHANGE_ME')) refused.push(key)
    if (!value.PUBLIC_ORIGIN.startsWith('https://') && !refused.includes('PUBLIC_ORIGIN'))
      refused.push('PUBLIC_ORIGIN')
    // A stand-in connection exists only in tests and local development (R151).
    if (value.ALLOW_STANDIN) refused.push('ALLOW_STANDIN')
  }
  if (otherSecrets.includes(value.CONNECTOR_SECRET)) refused.push('CONNECTOR_SECRET')
  if (refused.length > 0) throw new Error(`Invalid configuration: ${[...new Set(refused)].join(', ')}`)
  return {
    nodeEnv: value.NODE_ENV,
    port: value.PORT,
    databaseUrl: value.DATABASE_URL,
    connectorSecret: value.CONNECTOR_SECRET,
    masterKey: readMasterKey(value.CONNECTOR_MASTER_KEY_FILE),
    publicOrigin: new URL(value.PUBLIC_ORIGIN).origin,
    allowStandIn: value.ALLOW_STANDIN,
    standInUrl: value.STANDIN_PLATFORM_URL,
    live: {
      instagram: value.PLATFORM_LIVE_INSTAGRAM === '1',
      facebook: value.PLATFORM_LIVE_FACEBOOK === '1',
      linkedin: value.PLATFORM_LIVE_LINKEDIN === '1',
    },
  }
}

function readMasterKey(file: string): Buffer {
  const fail = () => new Error('Invalid configuration: CONNECTOR_MASTER_KEY_FILE')
  let text: string
  try {
    // Group or world access to the file that wraps every token is refused.
    if ((statSync(file).mode & 0o077) !== 0) throw fail()
    text = readFileSync(file, 'utf8').trim()
  } catch {
    throw fail()
  }
  if (!/^[0-9a-fA-F]{64}$/.test(text)) throw fail()
  return Buffer.from(text, 'hex')
}
