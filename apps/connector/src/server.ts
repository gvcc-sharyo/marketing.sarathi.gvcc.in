import express, { Router, type ErrorRequestHandler, type Express } from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Log } from './logger.ts'
import { serviceAuth } from './service-auth.ts'

export interface ConnectorServerDeps {
  secret: string
  log: Log
  now?: () => Date
  // Where the commands (connect, publish, find) are declared, behind the service token.
  mount?: (router: Router) => void
}

// Every route is behind the service token: there is no public route. The body is read as bytes first so its
// signature can be checked before anything is parsed.
export function createConnectorApp(deps: ConnectorServerDeps): Express {
  const app = express()
  app.disable('x-powered-by')
  const router = Router()
  router.use(express.raw({ type: () => true, limit: '1mb' }))
  router.use(serviceAuth(deps.secret, deps.now ?? (() => new Date())))
  router.get('/health', (_req, res) => {
    res.json({ ok: true })
  })
  deps.mount?.(router)
  app.use(router)
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found' } })
  })
  // Express knows an error handler by its four parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    // The name only: a message could carry something that came in with the request.
    deps.log('request_failed', {}, error)
    if (res.headersSent) return
    res.status(error?.status === 413 ? 413 : 400).json({ error: { code: 'bad_request' } })
  }
  app.use(onError)
  return app
}

export async function listen(
  app: Express,
  port: number,
  host = '0.0.0.0',
): Promise<{ url: string; stop(): Promise<void> }> {
  const server = await new Promise<Server>((resolve, reject) => {
    const listening = app.listen(port, host, (error?: Error) => (error ? reject(error) : resolve(listening)))
  })
  const address = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${address.port}`,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      }),
  }
}
