import type { Pool } from '@mkt/db'
import type { AdapterPlatform } from '@mkt/shared'
import type { Express } from 'express'
import { backendFor } from './adapters/registry.ts'
import type { ChannelBackend } from './adapters/types.ts'
import { createCommands, mountCommandRoutes } from './commands.ts'
import type { ConnectorConfig } from './config.ts'
import { createConnections } from './connections.ts'
import type { Log } from './logger.ts'
import { createConnectorApp } from './server.ts'
import { createTokenStore } from './token-store.ts'

// Puts the service together: used by main.ts and by the tests (which start it over the test database and the stand-in
// platform and talk to it as the core does).
export function buildConnector(input: {
  config: ConnectorConfig
  pool: Pool
  log: Log
  now?: () => Date
  backendOf?: (mode: 'real' | 'standin', platform: AdapterPlatform) => ChannelBackend
}) {
  const now = input.now ?? (() => new Date())
  const tokens = createTokenStore(input.config.masterKey)
  const backendOf = input.backendOf ?? ((mode, platform) => backendFor(mode, platform, input.config))
  const deps = { pool: input.pool, config: input.config, tokens, backendOf, now, log: input.log }
  const connections = createConnections(deps)
  const commands = createCommands({ ...deps, connections })
  const app: Express = createConnectorApp({
    secret: input.config.connectorSecret,
    log: input.log,
    now,
    mount: (router) => mountCommandRoutes(router, commands, connections, input.log),
  })
  return { app, connections, commands }
}
