import { z } from 'zod'
import { PASSWORD_MIN } from './auth/policy.ts'

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const

// An address, or `Name <address>` (the name may be quoted). No control characters, so no header can be injected.
const ADDRESS = '[^\\s<>@",;]+@[^\\s<>@",;]+\\.[^\\s<>@",;]+'
const MAIL_FROM_PATTERN = new RegExp(`^(?:${ADDRESS}|(?:"[^"\\r\\n]+"|[^<>"@,;\\r\\n]+?)\\s*<${ADDRESS}>)$`)

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.url(),
  AUDIT_DATABASE_URL: z.url(),
  QUEUE_DATABASE_URL: z.url(),
  OWNER_VIEW_DATABASE_URL: z.url(),
  AUTH_SECRET: z.string().min(32),
  WORKER_SECRET: z.string().min(32),
  ATTEMPT_TOKEN_SECRET: z.string().min(32),
  TRIGGER_SECRET: z.string().min(32),
  QUEUE_BACKLOG_LIMIT: z.coerce.number().int().positive().default(2000),
  // The shortest password accepted. 12 unless a deployment lowers it (the owner's choice for staging); never below 4,
  // and below 12 only on an address that starts with stg.
  // Staging only: no second factor at sign-in and no code for sensitive actions. Refused unless the public address
  // starts with stg., so production cannot run with it on.
  SECOND_FACTOR_OFF: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  PASSWORD_MIN_LENGTH: z.coerce.number().int().min(4).max(128).default(12),
  // Where a customer reaches a person, shown on the help drawer, the account and the public rules pages. Both are
  // optional: unset, the screens say to ask the account contact. The WhatsApp number is in full international form.
  SUPPORT_EMAIL: z.email().max(200).optional(),
  SUPPORT_WHATSAPP: z
    .string()
    .regex(/^\+[1-9][0-9]{7,14}$/)
    .optional(),
  // The seller on a GST tax invoice: the company's legal name and its address (one line; `\n` starts a new line on
  // the invoice). The GSTIN is the platform setting `gstin`, and the seller's state is its first two digits. With
  // either unset, no tax invoice is made (orders and payments still work).
  SELLER_LEGAL_NAME: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  SELLER_ADDRESS: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  // Razorpay: all three or none. The key id starts rzp_test_ (test mode) or rzp_live_; the secrets are never logged.
  RAZORPAY_KEY_ID: z
    .string()
    .regex(/^rzp_(test|live)_[A-Za-z0-9]{8,}$/)
    .optional(),
  RAZORPAY_KEY_SECRET: z.string().min(8).max(200).optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(8).max(200).optional(),
  // Staging only: with no Razorpay keys, take test orders with the stand-in. Refused unless the public address starts
  // with stg., so production cannot run with it on.
  PAYMENTS_STAND_IN: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Open self-serve sign-up: a visitor may make their own account and business. Off unless a deployment turns it on.
  SELF_SERVE_SIGN_UP: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Make a sign-up confirm its email address by a mailed link before paying. Needs mail (SMTP_URL).
  CONFIRM_EMAIL: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Offer picture posts on a photo made with AI. Needs GEMINI_API_KEY in the worker's settings.
  AI_PHOTOS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // The most one website report may spend, in US dollars (the worker stops asking when the next call could pass it).
  REPORT_COST_CEILING_USD: z.coerce.number().min(0.05).max(20).default(2),
  // The website report's second engine, Google Gemini: its own ceiling per report (never shared with Claude's) and
  // the model asked. The key is the worker's (GEMINI_API_KEY); without it the report says Gemini is not set up.
  REPORT_GEMINI_CEILING_USD: z.coerce.number().min(0.05).max(20).default(1.25),
  REPORT_GEMINI_MODEL: z
    .string()
    .regex(/^gemini-[a-z0-9.-]{1,60}$/)
    .default('gemini-3.5-flash-lite'),
  PUBLIC_ORIGIN: z.url(),
  // No missing-heartbeat alert until the daily n8n workflow is live.
  N8N_HEARTBEAT_EXPECTED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Mail: both or neither. SMTP_URL carries credentials, so it is never logged or put in an error.
  SMTP_URL: z.url().optional(),
  MAIL_FROM: z.string().regex(MAIL_FROM_PATTERN).optional(),
  LOG_LEVEL: z.enum(LEVELS).default('info'),
  // Proxies in front of the service (0 to 3). Required in production: the limiter keys on the client address.
  TRUST_PROXY: z
    .string()
    .regex(/^[0-3]$/)
    .optional(),
  // Error reporting; unset means none. The DSN is a credential, so it is never logged or put in an error.
  SENTRY_DSN: z.url().optional(),
  // The build or version label attached to error reports; unset means 'dev'.
  RELEASE: z.string().min(1).max(200).optional(),
  // Write-once audit copies in an S3-compatible bucket: URL, BUCKET, KEY_ID and SECRET together or not at all.
  // The key and secret are credentials, so they are never logged or put in an error.
  AUDIT_STORE_URL: z.url().optional(),
  AUDIT_STORE_BUCKET: z.string().min(3).max(63).optional(),
  AUDIT_STORE_KEY_ID: z.string().min(1).optional(),
  AUDIT_STORE_SECRET: z.string().min(1).optional(),
  AUDIT_STORE_RETENTION_DAYS: z.coerce.number().int().min(1).max(36500).default(400),
  // true when the bucket has Object Lock (the objects are then sent with a compliance-mode retention date); false
  // for a store that holds retention in a bucket rule (R2).
  AUDIT_STORE_OBJECT_LOCK: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
})

// Variables where an empty value means unset, so a blank line in a deployment file turns the feature off.
const BLANK_IS_UNSET = new Set([
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'SMTP_URL',
  'MAIL_FROM',
  'SENTRY_DSN',
  'SUPPORT_EMAIL',
  'SUPPORT_WHATSAPP',
  'SELLER_LEGAL_NAME',
  'SELLER_ADDRESS',
  'AUDIT_STORE_URL',
  'AUDIT_STORE_BUCKET',
  'AUDIT_STORE_KEY_ID',
  'AUDIT_STORE_SECRET',
])
const AUDIT_STORE_GROUP = [
  'AUDIT_STORE_URL',
  'AUDIT_STORE_BUCKET',
  'AUDIT_STORE_KEY_ID',
  'AUDIT_STORE_SECRET',
] as const

export interface Config {
  nodeEnv: 'development' | 'test' | 'production'
  port: number
  databaseUrl: string
  auditDatabaseUrl: string
  queueDatabaseUrl: string
  ownerViewDatabaseUrl: string
  authSecret: string
  workerSecret: string
  attemptTokenSecret: string
  triggerSecret: string
  queueBacklogLimit: number
  // Absent in a hand-built config (tests): PASSWORD_MIN then applies.
  passwordMinLength?: number
  // Absent in a hand-built config: the second factor is on.
  secondFactorOff?: boolean
  // Absent when neither SUPPORT_EMAIL nor SUPPORT_WHATSAPP is set.
  support?: SupportContact
  // Absent unless both SELLER_LEGAL_NAME and SELLER_ADDRESS are set: no tax invoice is made.
  seller?: SellerDetails
  // Absent: payments are off (unless the stand-in is on).
  razorpay?: { keyId: string; keySecret: string; webhookSecret: string }
  paymentsStandIn?: boolean
  selfServeSignUp?: boolean
  confirmEmail?: boolean
  aiPhotos?: boolean
  reportCostCeilingUsd?: number
  reportGeminiCeilingUsd?: number
  reportGeminiModel?: string
  publicOrigin: string
  n8nHeartbeatExpected: boolean
  smtpUrl?: string
  mailFrom?: string
  logLevel: (typeof LEVELS)[number]
  trustProxy: number
  sentryDsn?: string
  release?: string
  auditStore?: {
    url: string
    bucket: string
    keyId: string
    secret: string
    retentionDays: number
    objectLock: boolean
  }
}

export interface SupportContact {
  email: string | null
  whatsapp: string | null
}

export interface SellerDetails {
  legalName: string
  // One entry per line of the address, as printed.
  addressLines: string[]
}

// Reads only the variables the service knows. A failure names the variables and never prints a value.
export function loadConfig(env: Record<string, string | undefined>): Config {
  const picked: Record<string, string> = {}
  for (const key of Object.keys(schema.shape)) {
    const value = env[key]
    // An empty value is the same as unset, so a blank line in a deployment file turns mail off.
    if (value !== undefined && !(BLANK_IS_UNSET.has(key) && value === '')) {
      picked[key] = value
    }
  }
  const parsed = schema.safeParse(picked)
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))]
    throw new Error(`Invalid configuration: ${names.join(', ')}`)
  }
  const value = parsed.data
  if (value.NODE_ENV === 'production') {
    // Every value, whatever the variable: a template placeholder never reaches a running service. Names only.
    const refused = Object.entries(picked)
      .filter(([, v]) => v.includes('CHANGE_ME'))
      .map(([key]) => key)
    if (!value.PUBLIC_ORIGIN.startsWith('https://') && !refused.includes('PUBLIC_ORIGIN')) {
      refused.push('PUBLIC_ORIGIN')
    }
    if (value.TRUST_PROXY === undefined) refused.push('TRUST_PROXY')
    if (refused.length > 0) throw new Error(`Invalid configuration: ${refused.join(', ')}`)
  }
  if (value.SECOND_FACTOR_OFF && !new URL(value.PUBLIC_ORIGIN).hostname.startsWith('stg.')) {
    throw new Error('Invalid configuration: SECOND_FACTOR_OFF')
  }
  if (value.PAYMENTS_STAND_IN && !new URL(value.PUBLIC_ORIGIN).hostname.startsWith('stg.')) {
    throw new Error('Invalid configuration: PAYMENTS_STAND_IN')
  }
  // A short password is the owner's choice for staging only (R210): any other address keeps at least 12.
  if (value.PASSWORD_MIN_LENGTH < PASSWORD_MIN && !new URL(value.PUBLIC_ORIGIN).hostname.startsWith('stg.')) {
    throw new Error('Invalid configuration: PASSWORD_MIN_LENGTH')
  }
  // A staging address takes test keys only: a live key there would charge real cards while people click through.
  if (
    value.RAZORPAY_KEY_ID?.startsWith('rzp_live_') &&
    new URL(value.PUBLIC_ORIGIN).hostname.startsWith('stg.')
  ) {
    throw new Error('Invalid configuration: RAZORPAY_KEY_ID')
  }
  const rz = [value.RAZORPAY_KEY_ID, value.RAZORPAY_KEY_SECRET, value.RAZORPAY_WEBHOOK_SECRET]
  if (rz.some((v) => v !== undefined) && rz.some((v) => v === undefined)) {
    const names = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']
    throw new Error(`Invalid configuration: ${names.filter((_, i) => rz[i] === undefined).join(', ')}`)
  }
  // Four secrets, four purposes: one leaking must not open the others.
  const secrets = [value.AUTH_SECRET, value.WORKER_SECRET, value.ATTEMPT_TOKEN_SECRET, value.TRIGGER_SECRET]
  if (new Set(secrets).size !== secrets.length) {
    throw new Error('Invalid configuration: secrets must differ')
  }
  if (value.CONFIRM_EMAIL && !value.SMTP_URL) throw new Error('Invalid configuration: CONFIRM_EMAIL')
  if (value.SMTP_URL && !value.MAIL_FROM) throw new Error('Invalid configuration: MAIL_FROM')
  if (value.MAIL_FROM && !value.SMTP_URL) throw new Error('Invalid configuration: SMTP_URL')
  // The audit store: all four or none. Names the missing variables and prints no value.
  const storeMissing = AUDIT_STORE_GROUP.filter((key) => value[key] === undefined)
  const storeSet = storeMissing.length < AUDIT_STORE_GROUP.length
  if (storeMissing.length > 0 && storeSet) {
    throw new Error(`Invalid configuration: ${storeMissing.join(', ')}`)
  }
  const sellerAddress = (value.SELLER_ADDRESS ?? '')
    .split('\\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
  return {
    nodeEnv: value.NODE_ENV,
    port: value.PORT,
    databaseUrl: value.DATABASE_URL,
    auditDatabaseUrl: value.AUDIT_DATABASE_URL,
    queueDatabaseUrl: value.QUEUE_DATABASE_URL,
    ownerViewDatabaseUrl: value.OWNER_VIEW_DATABASE_URL,
    authSecret: value.AUTH_SECRET,
    workerSecret: value.WORKER_SECRET,
    attemptTokenSecret: value.ATTEMPT_TOKEN_SECRET,
    triggerSecret: value.TRIGGER_SECRET,
    queueBacklogLimit: value.QUEUE_BACKLOG_LIMIT,
    passwordMinLength: value.PASSWORD_MIN_LENGTH,
    secondFactorOff: value.SECOND_FACTOR_OFF,
    ...(value.SUPPORT_EMAIL || value.SUPPORT_WHATSAPP
      ? { support: { email: value.SUPPORT_EMAIL ?? null, whatsapp: value.SUPPORT_WHATSAPP ?? null } }
      : {}),
    ...(value.SELLER_LEGAL_NAME && sellerAddress.length > 0
      ? { seller: { legalName: value.SELLER_LEGAL_NAME, addressLines: sellerAddress } }
      : {}),
    ...(value.RAZORPAY_KEY_ID && value.RAZORPAY_KEY_SECRET && value.RAZORPAY_WEBHOOK_SECRET
      ? {
          razorpay: {
            keyId: value.RAZORPAY_KEY_ID,
            keySecret: value.RAZORPAY_KEY_SECRET,
            webhookSecret: value.RAZORPAY_WEBHOOK_SECRET,
          },
        }
      : {}),
    paymentsStandIn: value.PAYMENTS_STAND_IN,
    selfServeSignUp: value.SELF_SERVE_SIGN_UP,
    confirmEmail: value.CONFIRM_EMAIL,
    aiPhotos: value.AI_PHOTOS,
    reportCostCeilingUsd: value.REPORT_COST_CEILING_USD,
    reportGeminiCeilingUsd: value.REPORT_GEMINI_CEILING_USD,
    reportGeminiModel: value.REPORT_GEMINI_MODEL,
    publicOrigin: new URL(value.PUBLIC_ORIGIN).origin,
    n8nHeartbeatExpected: value.N8N_HEARTBEAT_EXPECTED,
    smtpUrl: value.SMTP_URL,
    mailFrom: value.MAIL_FROM,
    logLevel: value.LOG_LEVEL,
    trustProxy: Number(value.TRUST_PROXY ?? '0'),
    sentryDsn: value.SENTRY_DSN,
    release: value.RELEASE,
    auditStore:
      value.AUDIT_STORE_URL &&
      value.AUDIT_STORE_BUCKET &&
      value.AUDIT_STORE_KEY_ID &&
      value.AUDIT_STORE_SECRET
        ? {
            url: value.AUDIT_STORE_URL,
            bucket: value.AUDIT_STORE_BUCKET,
            keyId: value.AUDIT_STORE_KEY_ID,
            secret: value.AUDIT_STORE_SECRET,
            retentionDays: value.AUDIT_STORE_RETENTION_DAYS,
            objectLock: value.AUDIT_STORE_OBJECT_LOCK,
          }
        : undefined,
  }
}
