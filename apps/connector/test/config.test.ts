import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConnectorConfig } from '../src/config.ts'

const dir = mkdtempSync(join(tmpdir(), 'connector-config-'))
function keyFile(text: string, mode = 0o600): string {
  const file = join(dir, `key-${Math.random().toString(16).slice(2)}`)
  writeFileSync(file, text)
  chmodSync(file, mode)
  return file
}
const HEX = 'ab'.repeat(32)
const base = () => ({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://mkt_connection:x@localhost:5432/db',
  CONNECTOR_SECRET: 'connector-secret-'.padEnd(48, 'c'),
  CONNECTOR_MASTER_KEY_FILE: keyFile(HEX + '\n'),
  PUBLIC_ORIGIN: 'https://app.example.test',
})
const names = (env: Record<string, string | undefined>, others: string[] = []) => {
  try {
    loadConnectorConfig(env, others)
    return null
  } catch (error) {
    return (error as Error).message
  }
}

describe('the connector configuration', () => {
  it('reads a good one and holds the master key as 32 bytes', () => {
    const config = loadConnectorConfig(base())
    expect(config.masterKey).toHaveLength(32)
    expect(config.port).toBe(4100)
    expect(config.allowStandIn).toBe(false)
    expect(config.live).toEqual({ instagram: false, facebook: false, linkedin: false })
  })

  it('refuses a missing key file, a key of 31 bytes, a non-hex key and a file the group can read', () => {
    expect(names({ ...base(), CONNECTOR_MASTER_KEY_FILE: join(dir, 'nothing') })).toBe(
      'Invalid configuration: CONNECTOR_MASTER_KEY_FILE',
    )
    expect(names({ ...base(), CONNECTOR_MASTER_KEY_FILE: keyFile('ab'.repeat(31)) })).toBe(
      'Invalid configuration: CONNECTOR_MASTER_KEY_FILE',
    )
    expect(names({ ...base(), CONNECTOR_MASTER_KEY_FILE: keyFile('zz'.repeat(32)) })).toBe(
      'Invalid configuration: CONNECTOR_MASTER_KEY_FILE',
    )
    expect(names({ ...base(), CONNECTOR_MASTER_KEY_FILE: keyFile(HEX, 0o640) })).toBe(
      'Invalid configuration: CONNECTOR_MASTER_KEY_FILE',
    )
  })

  it('refuses a connector secret equal to another service secret, and says the name, never the value', () => {
    const env = base()
    const message = names(env, [env.CONNECTOR_SECRET])
    expect(message).toBe('Invalid configuration: CONNECTOR_SECRET')
    expect(message).not.toContain(env.CONNECTOR_SECRET)
    expect(names({ ...env, CONNECTOR_SECRET: 'short' })).toBe('Invalid configuration: CONNECTOR_SECRET')
  })

  it('accepts ALLOW_STANDIN in test and development and refuses it in production (R151)', () => {
    expect(loadConnectorConfig({ ...base(), ALLOW_STANDIN: 'true' }).allowStandIn).toBe(true)
    expect(
      loadConnectorConfig({ ...base(), NODE_ENV: 'development', ALLOW_STANDIN: 'true' }).allowStandIn,
    ).toBe(true)
    expect(names({ ...base(), NODE_ENV: 'production', ALLOW_STANDIN: 'true' })).toBe(
      'Invalid configuration: ALLOW_STANDIN',
    )
    expect(names({ ...base(), NODE_ENV: 'production', TRUST: '1' })).toBeNull()
  })

  it('refuses a template placeholder in production', () => {
    expect(names({ ...base(), NODE_ENV: 'production', CONNECTOR_SECRET: 'CHANGE_ME'.padEnd(40, '_') })).toBe(
      'Invalid configuration: CONNECTOR_SECRET',
    )
  })
})
