import { randomBytes } from 'node:crypto'
import { createPool, type Pool } from '@mkt/db'
import { buildConnector } from '../../connector/src/build.ts'
import { createStandInPlatform, type StandInPlatform } from '../../connector/src/adapters/standin-platform.ts'
import type { ConnectorConfig } from '../../connector/src/config.ts'
import { createLog } from '../../connector/src/logger.ts'
import { listen } from '../../connector/src/server.ts'
import { httpConnector } from '../src/publishing/connector-http.ts'
import type { ConnectorPort } from '../src/publishing/connector-port.ts'
import { ORIGIN, type Stack } from './support.ts'

// The real connection service in process, over the test database (as the connection role) and the recorded stand-in
// platform, reached through the core's own signed HTTP client. The stack is built first with a lazy port, because the
// service needs the stack's database.
export function lazyConnector(): { port: ConnectorPort; use(real: ConnectorPort): void } {
  let target: ConnectorPort | null = null
  const to = <K extends keyof ConnectorPort>(name: K): ConnectorPort[K] =>
    ((...args: unknown[]) => (target![name] as (...a: unknown[]) => unknown)(...args)) as ConnectorPort[K]
  return {
    port: {
      startConnect: to('startConnect'),
      finishConnect: to('finishConnect'),
      connectStandIn: to('connectStandIn'),
      revoke: to('revoke'),
      publish: to('publish'),
      find: to('find'),
    },
    use(real) {
      target = real
    },
  }
}

export interface RunningConnector {
  port: ConnectorPort
  standIn: StandInPlatform
  secret: string
  pool: Pool
  // The log lines of the service, for the tests that grep them.
  lines: string[]
  stop(): Promise<void>
}

export async function startConnector(
  stack: Pick<Stack, 'db'>,
  options: { backendTimeoutMs?: number; fetchTimeoutMs?: number } = {},
): Promise<RunningConnector> {
  const standIn = await createStandInPlatform()
  const secret = 'connector-secret-'.padEnd(48, 'c')
  const pool = createPool(stack.db.urlFor('connection'))
  const lines: string[] = []
  const config: ConnectorConfig = {
    nodeEnv: 'test',
    port: 0,
    databaseUrl: stack.db.urlFor('connection'),
    connectorSecret: secret,
    masterKey: randomBytes(32),
    publicOrigin: ORIGIN,
    allowStandIn: true,
    standInUrl: standIn.url,
    live: { instagram: false, facebook: false, linkedin: false },
  }
  const log = createLog((l) => lines.push(l))
  const { app } = buildConnector({ config, pool, log })
  const server = await listen(app, 0, '127.0.0.1')
  return {
    port: httpConnector(server.url, secret, { timeoutMs: options.fetchTimeoutMs }),
    standIn,
    secret,
    pool,
    lines,
    async stop() {
      await server.stop()
      await standIn.stop()
      await pool.end()
    },
  }
}
