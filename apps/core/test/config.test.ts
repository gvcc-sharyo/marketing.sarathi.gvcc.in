import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.ts'

const base = {
  DATABASE_URL: 'postgres://app:pw@127.0.0.1:5432/mkt',
  AUDIT_DATABASE_URL: 'postgres://audit:pw@127.0.0.1:5432/mkt',
  QUEUE_DATABASE_URL: 'postgres://queue:pw@127.0.0.1:5432/mkt',
  OWNER_VIEW_DATABASE_URL: 'postgres://owner:pw@127.0.0.1:5432/mkt',
  AUTH_SECRET: 'a'.repeat(32),
  WORKER_SECRET: 'w'.repeat(32),
  ATTEMPT_TOKEN_SECRET: 't'.repeat(32),
  TRIGGER_SECRET: 'g'.repeat(32),
  PUBLIC_ORIGIN: 'https://app.example.test',
}

describe('loadConfig', () => {
  it('applies defaults and ignores unrelated variables', () => {
    const config = loadConfig({ ...base, PATH: '/usr/bin', HOME: '/root' })
    expect(config).toMatchObject({
      nodeEnv: 'development',
      port: 4000,
      logLevel: 'info',
      publicOrigin: 'https://app.example.test',
      queueDatabaseUrl: base.QUEUE_DATABASE_URL,
      workerSecret: base.WORKER_SECRET,
      triggerSecret: base.TRIGGER_SECRET,
      attemptTokenSecret: base.ATTEMPT_TOKEN_SECRET,
      queueBacklogLimit: 2000,
      ownerViewDatabaseUrl: base.OWNER_VIEW_DATABASE_URL,
      n8nHeartbeatExpected: false,
    })
  })

  it('keeps the password minimum at 12 unless the deployment lowers it, and never below 4', () => {
    const staging = { ...base, PUBLIC_ORIGIN: 'https://stg.marketing.example.test' }
    expect(loadConfig(base).passwordMinLength).toBe(12)
    expect(loadConfig({ ...staging, PASSWORD_MIN_LENGTH: '5' }).passwordMinLength).toBe(5)
    expect(loadConfig({ ...staging, PASSWORD_MIN_LENGTH: '4' }).passwordMinLength).toBe(4)
    expect(() => loadConfig({ ...staging, PASSWORD_MIN_LENGTH: '3' })).toThrow()
    expect(() => loadConfig({ ...base, PASSWORD_MIN_LENGTH: '129' })).toThrow()
  })

  it('lowers the password minimum below 12 only on a staging address', () => {
    expect(() => loadConfig({ ...base, PASSWORD_MIN_LENGTH: '4' })).toThrow(
      'Invalid configuration: PASSWORD_MIN_LENGTH',
    )
    expect(() =>
      loadConfig({ ...base, PUBLIC_ORIGIN: 'https://marketing.sarathi.gvcc.in', PASSWORD_MIN_LENGTH: '11' }),
    ).toThrow('Invalid configuration: PASSWORD_MIN_LENGTH')
    expect(
      loadConfig({ ...base, PUBLIC_ORIGIN: 'https://marketing.sarathi.gvcc.in', PASSWORD_MIN_LENGTH: '12' })
        .passwordMinLength,
    ).toBe(12)
    expect(loadConfig({ ...base, PASSWORD_MIN_LENGTH: '20' }).passwordMinLength).toBe(20)
  })

  it('reads the optional support contact, a blank line being the same as unset', () => {
    expect(loadConfig(base).support).toBeUndefined()
    expect(loadConfig({ ...base, SUPPORT_EMAIL: '', SUPPORT_WHATSAPP: '' }).support).toBeUndefined()
    expect(loadConfig({ ...base, SUPPORT_EMAIL: 'help@example.test' }).support).toEqual({
      email: 'help@example.test',
      whatsapp: null,
    })
    expect(
      loadConfig({ ...base, SUPPORT_EMAIL: 'help@example.test', SUPPORT_WHATSAPP: '+910000000000' }).support,
    ).toEqual({ email: 'help@example.test', whatsapp: '+910000000000' })
    expect(() => loadConfig({ ...base, SUPPORT_EMAIL: 'not an address' })).toThrow('SUPPORT_EMAIL')
    // The WhatsApp number in full international form: a plus, the country code, digits only.
    for (const bad of ['0000000000', '+91 00000 00000', '+0123456789', '+91000']) {
      expect(() => loadConfig({ ...base, SUPPORT_WHATSAPP: bad }), bad).toThrow('SUPPORT_WHATSAPP')
    }
  })

  it('reads the seller for tax invoices only when both the legal name and the address are set', () => {
    expect(loadConfig(base).seller).toBeUndefined()
    expect(loadConfig({ ...base, SELLER_LEGAL_NAME: '', SELLER_ADDRESS: '' }).seller).toBeUndefined()
    expect(loadConfig({ ...base, SELLER_LEGAL_NAME: 'Example Seller Pvt Ltd' }).seller).toBeUndefined()
    expect(loadConfig({ ...base, SELLER_ADDRESS: '1 Test Road' }).seller).toBeUndefined()
    expect(
      loadConfig({
        ...base,
        SELLER_LEGAL_NAME: ' Example Seller Pvt Ltd ',
        SELLER_ADDRESS: '1 Test Road\\n Test Town 560000 \\n\\nKarnataka',
      }).seller,
    ).toEqual({
      legalName: 'Example Seller Pvt Ltd',
      addressLines: ['1 Test Road', 'Test Town 560000', 'Karnataka'],
    })
    expect(
      loadConfig({ ...base, SELLER_LEGAL_NAME: 'Example', SELLER_ADDRESS: '\\n\\n' }).seller,
    ).toBeUndefined()
    expect(() => loadConfig({ ...base, SELLER_LEGAL_NAME: 'a\u0007b' })).toThrow('SELLER_LEGAL_NAME')
    expect(() => loadConfig({ ...base, SELLER_ADDRESS: 'x'.repeat(501) })).toThrow('SELLER_ADDRESS')
  })

  it('turns the second factor off only on a staging address, and not by default', () => {
    expect(loadConfig(base).secondFactorOff).toBe(false)
    const staging = { ...base, PUBLIC_ORIGIN: 'https://stg.marketing.example.test' }
    expect(loadConfig({ ...staging, SECOND_FACTOR_OFF: 'true' }).secondFactorOff).toBe(true)
    expect(loadConfig({ ...staging, SECOND_FACTOR_OFF: 'false' }).secondFactorOff).toBe(false)
    // Production's address, or any address that does not start with stg., refuses to start with it on.
    expect(() => loadConfig({ ...base, SECOND_FACTOR_OFF: 'true' })).toThrow('SECOND_FACTOR_OFF')
    expect(() =>
      loadConfig({ ...base, PUBLIC_ORIGIN: 'https://marketing.sarathi.gvcc.in', SECOND_FACTOR_OFF: 'true' }),
    ).toThrow('SECOND_FACTOR_OFF')
  })

  it('reads the Razorpay keys all together or not at all, and never prints them', () => {
    const keys = {
      RAZORPAY_KEY_ID: 'rzp_test_abcdefgh12',
      RAZORPAY_KEY_SECRET: 'secret-value-123',
      RAZORPAY_WEBHOOK_SECRET: 'webhook-value-123',
    }
    expect(loadConfig(base).razorpay).toBeUndefined()
    expect(loadConfig({ ...base, ...keys }).razorpay).toEqual({
      keyId: 'rzp_test_abcdefgh12',
      keySecret: 'secret-value-123',
      webhookSecret: 'webhook-value-123',
    })
    // a blank line in the deployment file is the same as unset
    expect(loadConfig({ ...base, RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '' }).razorpay).toBeUndefined()
    expect(() => loadConfig({ ...base, RAZORPAY_KEY_ID: keys.RAZORPAY_KEY_ID })).toThrow(
      'RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET',
    )
    expect(() => loadConfig({ ...base, ...keys, RAZORPAY_KEY_ID: 'not-a-key' })).toThrow('RAZORPAY_KEY_ID')
    try {
      loadConfig({ ...base, RAZORPAY_KEY_SECRET: keys.RAZORPAY_KEY_SECRET })
    } catch (error) {
      expect(String(error)).not.toContain(keys.RAZORPAY_KEY_SECRET)
    }
  })

  it('refuses a live Razorpay key on a staging address, and accepts it on the real one', () => {
    const live = {
      RAZORPAY_KEY_ID: 'rzp_live_abcdefgh12',
      RAZORPAY_KEY_SECRET: 'secret-value-123',
      RAZORPAY_WEBHOOK_SECRET: 'webhook-value-123',
    }
    expect(() =>
      loadConfig({ ...base, PUBLIC_ORIGIN: 'https://stg.marketing.sarathi.gvcc.in', ...live }),
    ).toThrow('RAZORPAY_KEY_ID')
    expect(
      loadConfig({ ...base, PUBLIC_ORIGIN: 'https://marketing.sarathi.gvcc.in', ...live }).razorpay?.keyId,
    ).toBe('rzp_live_abcdefgh12')
  })

  it('takes stand-in test payments only on a staging address, and not by default', () => {
    expect(loadConfig(base).paymentsStandIn).toBe(false)
    const staging = { ...base, PUBLIC_ORIGIN: 'https://stg.marketing.example.test' }
    expect(loadConfig({ ...staging, PAYMENTS_STAND_IN: 'true' }).paymentsStandIn).toBe(true)
    expect(() => loadConfig({ ...base, PAYMENTS_STAND_IN: 'true' })).toThrow('PAYMENTS_STAND_IN')
    expect(() =>
      loadConfig({ ...base, PUBLIC_ORIGIN: 'https://marketing.sarathi.gvcc.in', PAYMENTS_STAND_IN: 'true' }),
    ).toThrow('PAYMENTS_STAND_IN')
  })

  it('asks customers to confirm their email only when told to, and only where mail can be sent', () => {
    expect(loadConfig(base).confirmEmail).toBe(false)
    const mail = { SMTP_URL: 'smtps://user:pass@mail.example.test:465', MAIL_FROM: 'no-reply@example.test' }
    expect(loadConfig({ ...base, ...mail, CONFIRM_EMAIL: 'true' }).confirmEmail).toBe(true)
    expect(() => loadConfig({ ...base, CONFIRM_EMAIL: 'true' })).toThrow('CONFIRM_EMAIL')
  })

  it('offers photos made with AI only when told to', () => {
    expect(loadConfig(base).aiPhotos).toBe(false)
    expect(loadConfig({ ...base, AI_PHOTOS: 'true' }).aiPhotos).toBe(true)
  })

  it("reads the report's Gemini ceiling and model, 1.25 USD and gemini-3.5-flash-lite by default", () => {
    expect(loadConfig(base)).toMatchObject({
      reportCostCeilingUsd: 2,
      reportGeminiCeilingUsd: 1.25,
      reportGeminiModel: 'gemini-3.5-flash-lite',
    })
    expect(
      loadConfig({ ...base, REPORT_GEMINI_CEILING_USD: '0.5', REPORT_GEMINI_MODEL: 'gemini-3.6-flash' }),
    ).toMatchObject({ reportGeminiCeilingUsd: 0.5, reportGeminiModel: 'gemini-3.6-flash' })
    expect(() => loadConfig({ ...base, REPORT_GEMINI_CEILING_USD: '0' })).toThrow('REPORT_GEMINI_CEILING_USD')
    expect(() => loadConfig({ ...base, REPORT_GEMINI_MODEL: 'claude-sonnet-5-5' })).toThrow(
      'REPORT_GEMINI_MODEL',
    )
  })

  it('reads the backlog limit when it is set', () => {
    expect(loadConfig({ ...base, QUEUE_BACKLOG_LIMIT: '50' }).queueBacklogLimit).toBe(50)
  })

  it('refuses secrets that are equal, without printing them', () => {
    const same = 's'.repeat(32)
    for (const env of [
      { ...base, WORKER_SECRET: same, ATTEMPT_TOKEN_SECRET: same },
      { ...base, WORKER_SECRET: base.AUTH_SECRET },
      { ...base, ATTEMPT_TOKEN_SECRET: base.AUTH_SECRET },
      { ...base, TRIGGER_SECRET: base.AUTH_SECRET },
      { ...base, TRIGGER_SECRET: base.WORKER_SECRET },
      { ...base, TRIGGER_SECRET: base.ATTEMPT_TOKEN_SECRET },
    ]) {
      expect(() => loadConfig(env)).toThrow('Invalid configuration: secrets must differ')
      expect(() => loadConfig(env)).not.toThrow(same)
    }
  })

  it('names only the missing queue variables', () => {
    const rest: Record<string, string> = { ...base }
    delete rest.WORKER_SECRET
    let message = ''
    try {
      loadConfig(rest)
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toBe('Invalid configuration: WORKER_SECRET')
  })

  it('requires a trigger secret of at least 32 characters, naming only the variable', () => {
    const missing: Record<string, string> = { ...base }
    delete missing.TRIGGER_SECRET
    expect(() => loadConfig(missing)).toThrow('Invalid configuration: TRIGGER_SECRET')
    expect(() => loadConfig({ ...base, TRIGGER_SECRET: 'short' })).toThrow(
      'Invalid configuration: TRIGGER_SECRET',
    )
  })

  it('requires the owner-view database url, naming only the variable', () => {
    const missing: Record<string, string> = { ...base }
    delete missing.OWNER_VIEW_DATABASE_URL
    expect(() => loadConfig(missing)).toThrow('Invalid configuration: OWNER_VIEW_DATABASE_URL')
    expect(() => loadConfig({ ...base, OWNER_VIEW_DATABASE_URL: 'nope' })).toThrow(
      'Invalid configuration: OWNER_VIEW_DATABASE_URL',
    )
  })

  it('reads the heartbeat expectation as a strict boolean, false by default', () => {
    expect(loadConfig({ ...base, N8N_HEARTBEAT_EXPECTED: 'true' }).n8nHeartbeatExpected).toBe(true)
    expect(loadConfig({ ...base, N8N_HEARTBEAT_EXPECTED: 'false' }).n8nHeartbeatExpected).toBe(false)
    expect(() => loadConfig({ ...base, N8N_HEARTBEAT_EXPECTED: 'yes' })).toThrow(
      'Invalid configuration: N8N_HEARTBEAT_EXPECTED',
    )
  })

  it('reduces the public origin to scheme, host and port', () => {
    const config = loadConfig({ ...base, PUBLIC_ORIGIN: 'https://app.example.test/some/path/' })
    expect(config.publicOrigin).toBe('https://app.example.test')
  })

  it('names every bad variable and prints no value', () => {
    const secret = 'short-secret'
    let message = ''
    try {
      loadConfig({ AUTH_SECRET: secret, PUBLIC_ORIGIN: 'not a url' })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('DATABASE_URL')
    expect(message).toContain('AUDIT_DATABASE_URL')
    expect(message).toContain('AUTH_SECRET')
    expect(message).toContain('PUBLIC_ORIGIN')
    expect(message).not.toContain(secret)
  })
})

const production = {
  ...base,
  NODE_ENV: 'production',
  TRUST_PROXY: '1',
}

describe('production refusals', () => {
  it('refuses CHANGE_ME in any value when NODE_ENV=production, naming the variable and not the value', () => {
    for (const key of Object.keys(production).filter((k) => k !== 'NODE_ENV' && k !== 'TRUST_PROXY')) {
      const value = `${'z'.repeat(40)}CHANGE_ME`
      const env: Record<string, string> = { ...production }
      env[key] = key.endsWith('_URL') || key === 'PUBLIC_ORIGIN' ? `https://u:${value}@host.test/x` : value
      let message = ''
      try {
        loadConfig(env)
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toContain(key)
      expect(message).not.toContain('CHANGE_ME')
      expect(message).not.toContain('zzzz')
    }
  })

  it('applies the CHANGE_ME refusal to a variable outside the base set, such as the Sentry DSN', () => {
    expect(() =>
      loadConfig({ ...production, SENTRY_DSN: 'https://CHANGE_ME@o0.ingest.example.test/1' }),
    ).toThrow('SENTRY_DSN')
  })

  it('refuses an http PUBLIC_ORIGIN in production', () => {
    expect(() => loadConfig({ ...production, PUBLIC_ORIGIN: 'http://app.example.test' })).toThrow(
      'Invalid configuration: PUBLIC_ORIGIN',
    )
  })

  it('requires TRUST_PROXY in production', () => {
    const rest: Record<string, string> = { ...production }
    delete rest.TRUST_PROXY
    expect(() => loadConfig(rest)).toThrow('Invalid configuration: TRUST_PROXY')
  })

  it('reads TRUST_PROXY as an integer from 0 to 3', () => {
    expect(loadConfig({ ...production, TRUST_PROXY: '0' }).trustProxy).toBe(0)
    expect(loadConfig({ ...production, TRUST_PROXY: '3' }).trustProxy).toBe(3)
    for (const bad of ['4', '-1', '1.5', 'yes', '']) {
      expect(() => loadConfig({ ...production, TRUST_PROXY: bad })).toThrow(
        'Invalid configuration: TRUST_PROXY',
      )
    }
  })

  it('accepts a complete production environment and carries the Sentry DSN', () => {
    const dsn = 'https://key@o0.ingest.example.test/1'
    const config = loadConfig({ ...production, SENTRY_DSN: dsn })
    expect(config).toMatchObject({ nodeEnv: 'production', trustProxy: 1, sentryDsn: dsn })
  })

  it('defaults TRUST_PROXY to 0 outside production', () => {
    expect(loadConfig(base).trustProxy).toBe(0)
    expect(loadConfig(base).sentryDsn).toBeUndefined()
  })

  it('accepts the development example unchanged outside production', () => {
    const text = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8')
    const env: Record<string, string> = {}
    for (const line of text.split('\n')) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line)
      if (match?.[1]) env[match[1]] = match[2] ?? ''
    }
    expect(env.AUTH_SECRET).toContain('CHANGE_ME')
    expect(() => loadConfig(env)).not.toThrow()
    expect(() => loadConfig({ ...env, NODE_ENV: 'production', TRUST_PROXY: '1' })).toThrow(
      /Invalid configuration: .*DATABASE_URL/,
    )
  })
})

describe('the owner-view pool is not optional', () => {
  it('refuses to start without OWNER_VIEW_DATABASE_URL, because the audit screens need it', () => {
    const rest: Record<string, string> = { ...base }
    delete rest.OWNER_VIEW_DATABASE_URL
    expect(() => loadConfig(rest)).toThrow(/OWNER_VIEW_DATABASE_URL/)
  })
})

describe('the write-once audit store settings', () => {
  const store = {
    AUDIT_STORE_URL: 'https://acct.r2.example.test',
    AUDIT_STORE_BUCKET: 'audit',
    AUDIT_STORE_KEY_ID: 'key-id',
    AUDIT_STORE_SECRET: 'store-secret',
  }

  it('is absent when none are set, and blank counts as unset', () => {
    expect(loadConfig(base).auditStore).toBeUndefined()
    const blank = {
      AUDIT_STORE_URL: '',
      AUDIT_STORE_BUCKET: '',
      AUDIT_STORE_KEY_ID: '',
      AUDIT_STORE_SECRET: '',
    }
    expect(loadConfig({ ...base, ...blank }).auditStore).toBeUndefined()
  })

  it('carries the settings with 400 days and no object lock by default', () => {
    expect(loadConfig({ ...base, ...store }).auditStore).toEqual({
      url: 'https://acct.r2.example.test',
      bucket: 'audit',
      keyId: 'key-id',
      secret: 'store-secret',
      retentionDays: 400,
      objectLock: false,
    })
    const config = loadConfig({
      ...base,
      ...store,
      AUDIT_STORE_RETENTION_DAYS: '30',
      AUDIT_STORE_OBJECT_LOCK: 'true',
    })
    expect(config.auditStore).toMatchObject({ retentionDays: 30, objectLock: true })
  })

  it('needs all of URL, BUCKET, KEY_ID and SECRET or none, naming the missing ones and no value', () => {
    for (const key of Object.keys(store)) {
      const partial: Record<string, string> = { ...base, ...store }
      delete partial[key]
      let message = ''
      try {
        loadConfig(partial)
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toContain(key)
      expect(message).not.toContain('store-secret')
    }
    // The tuning values alone (as in a deployment file with the store left blank) are harmless.
    expect(
      loadConfig({ ...base, AUDIT_STORE_RETENTION_DAYS: '400', AUDIT_STORE_OBJECT_LOCK: 'false' }).auditStore,
    ).toBeUndefined()
  })

  it('rejects a bad retention or lock value', () => {
    expect(() => loadConfig({ ...base, ...store, AUDIT_STORE_RETENTION_DAYS: '0' })).toThrow(
      'AUDIT_STORE_RETENTION_DAYS',
    )
    expect(() => loadConfig({ ...base, ...store, AUDIT_STORE_OBJECT_LOCK: 'yes' })).toThrow(
      'AUDIT_STORE_OBJECT_LOCK',
    )
  })

  it('refuses AUDIT_STORE_SECRET=CHANGE_ME in production, naming the variable and not the value', () => {
    let message = ''
    try {
      loadConfig({
        ...base,
        ...store,
        NODE_ENV: 'production',
        TRUST_PROXY: '1',
        AUDIT_STORE_SECRET: 'CHANGE_ME',
      })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('AUDIT_STORE_SECRET')
    expect(message).not.toContain('CHANGE_ME')
  })
})
