import { createPool } from '@mkt/db'
import { loadConnectorConfig } from './config.ts'
import { createLog } from './logger.ts'
import { buildConnector } from './build.ts'
import { listen } from './server.ts'

const config = loadConnectorConfig(process.env)
const log = createLog()
const pool = createPool(config.databaseUrl)
pool.on('error', (error) => log('database_error', {}, error))
const { app, connections } = buildConnector({ config, pool, log })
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
