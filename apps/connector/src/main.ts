import { createPool } from '@mkt/db'
import { loadConnectorConfig } from './config.ts'
import { createLog } from './logger.ts'
import { backendFor } from './adapters/registry.ts'
import { createCommands, mountCommandRoutes } from './commands.ts'
import { createConnections } from './connections.ts'
import { createConnectorApp, listen } from './server.ts'
import { createTokenStore } from './token-store.ts'

const config = loadConnectorConfig(process.env)
const log = createLog()
const pool = createPool(config.databaseUrl)
pool.on('error', (error) => log('database_error', {}, error))
const tokens = createTokenStore(config.masterKey)
const backendOf = (mode: 'real' | 'standin', platform: 'instagram' | 'facebook' | 'linkedin') =>
  backendFor(mode, platform, config)
const connections = createConnections({ pool, config, tokens, backendOf, now: () => new Date(), log })
const commands = createCommands({ pool, config, tokens, backendOf, connections, now: () => new Date(), log })
const app = createConnectorApp({
  secret: config.connectorSecret,
  log,
  mount: (router) => mountCommandRoutes(router, commands, connections, log),
})
// Real connections are renewed ahead of expiry: a look every minute.
const refreshTimer = setInterval(() => {
  connections.refreshDue().catch((error) => log('refresh_tick_failed', {}, error))
}, 60_000)
const server = await listen(app, config.port)
log('connector_started', { count: config.port })

let stopping = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (stopping) return
    stopping = true
    clearInterval(refreshTimer)
    server.stop().then(
      () =>
        pool.end().then(
          () => process.exit(0),
          () => process.exit(1),
        ),
      () => process.exit(1),
    )
  })
}
