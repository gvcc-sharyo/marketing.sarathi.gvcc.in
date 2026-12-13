import { withBrand, type Pool } from '@mkt/db'
import { ADAPTER_PLATFORMS, PLATFORM_NAMES } from '@mkt/shared'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { verifySecondFactorCode } from '../access/step-up.ts'
import type { Auth } from '../auth/options.ts'
import { principalOf } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { connectionOf, listConnections } from '../publishing/connections.ts'
import type { ConnectorPort } from '../publishing/connector-port.ts'
import { inputOf, validate } from '../validate.ts'

export interface ConnectionRouteDeps {
  auth: Auth
  pool: Pool
  audit: AuditSink
  connector: ConnectorPort
  // The configured public origin: the platform sends the person back to it, and nothing from a request is used.
  origin: string
  // A connection to the recorded stand-in platform: tests and local development only (R151).
  allowStandIn: boolean
}

const brandParams = z.strictObject({ brandId: z.uuid() })
const connectionParams = z.strictObject({ brandId: z.uuid(), connectionId: z.uuid() })
const code = z.string().regex(/^\d{6}$/)
const platform = z.enum(ADAPTER_PLATFORMS)
const startBody = z.strictObject({ platform, code })
const codeBody = z.strictObject({ code })
const liveBody = z.strictObject({ live: z.boolean(), code })
const standInBody = z.strictObject({ platform })
const callbackQuery = z.object({ state: z.string().min(1).max(200), code: z.string().min(1).max(2000) })

const forbidden = () => new AppError(403, 'forbidden', 'You do not have permission to do this.')

export function registerConnectionRoutes(table: RouteTable, deps: ConnectionRouteDeps): void {
  const callbackUri = `${deps.origin}/api/v1/connections/callback`
  const screen = (brandId: string, query: string) =>
    `${deps.origin}/b/${brandId}/settings/connections${query}`

  table.add({
    method: 'get',
    path: '/brands/:brandId/connections',
    access: { kind: 'permission', permission: 'view_content' },
    summary: 'The brand’s connections to its channels: status, account name, live switch (never a token)',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        res.json({ connections: await listConnections(deps.pool, brandContextOf(res).brandId) })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/connections/start',
    access: { kind: 'permission', permission: 'connect_accounts' },
    summary:
      'Start connecting a channel: asks for the actor’s own code, returns the platform’s sign-in address',
    handlers: [
      validate({ params: brandParams, body: startBody }),
      async (req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof startBody> }>(res)
        await verifySecondFactorCode(deps.auth, req, body.code)
        const started = await deps.connector.startConnect({
          brandId: brandContextOf(res).brandId,
          platform: body.platform,
          userId: principalOf(res).userId,
          redirectUri: callbackUri,
        })
        res.json({ authorizeUrl: started.authorizeUrl })
      },
    ],
  })

  // The platform sends the person back here. The brand is taken from the state, which the connection service accepts
  // only once, only for the person who started it and only within ten minutes.
  table.add({
    method: 'get',
    path: '/connections/callback',
    access: { kind: 'signed_in' },
    summary: 'Where the platform sends the person back after they allowed the connection',
    handlers: [
      validate({ query: callbackQuery }),
      async (_req, res) => {
        const { query } = inputOf<{ query: z.infer<typeof callbackQuery> }>(res)
        const principal = principalOf(res)
        const brandId = query.state.split('.')[0] ?? ''
        const allowed =
          principal.isPlatformOwner ||
          principal.memberships.some((m) => m.brandId === brandId && m.role === 'brand_admin')
        if (!allowed) return void res.redirect(302, `${deps.origin}/`)
        try {
          const done = await deps.connector.finishConnect({
            state: query.state,
            code: query.code,
            userId: principal.userId,
          })
          await deps.audit.record({
            action: 'connection.connected',
            actor: principal.userId,
            subject: done.connectionId,
            brandId: done.brandId,
            outcome: 'success',
            detail: { platform: done.platform },
          })
          res.redirect(302, screen(done.brandId, `?connected=${done.platform}`))
        } catch {
          res.redirect(302, screen(brandId, '?connect_failed=1'))
        }
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/connections/:connectionId/disconnect',
    access: { kind: 'permission', permission: 'connect_accounts' },
    summary:
      'Disconnect a channel: the platform is asked to revoke, the tokens are deleted; asks for the actor’s own code',
    handlers: [
      validate({ params: connectionParams, body: codeBody }),
      async (req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof connectionParams>
          body: z.infer<typeof codeBody>
        }>(res)
        const brandId = brandContextOf(res).brandId
        const connection = await connectionOf(deps.pool, brandId, params.connectionId)
        if (connection === null || connection.status === 'revoked')
          throw new AppError(404, 'not_found', 'There is nothing at this address.')
        await verifySecondFactorCode(deps.auth, req, body.code)
        const result = await deps.connector.revoke({ brandId, connectionId: connection.id })
        await deps.audit.record({
          action: 'connection.disconnected',
          actor: principalOf(res).userId,
          subject: connection.id,
          brandId,
          outcome: 'success',
          detail: { platform: connection.platform, platformConfirmed: result.confirmed },
        })
        res.json({ disconnected: true, platformConfirmed: result.confirmed })
      },
    ],
  })

  table.add({
    method: 'patch',
    path: '/brands/:brandId/connections/:connectionId',
    access: { kind: 'permission', permission: 'connect_accounts' },
    summary: 'Switch a connection live or off (the platform owner only); asks for the actor’s own code',
    handlers: [
      validate({ params: connectionParams, body: liveBody }),
      async (req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof connectionParams>
          body: z.infer<typeof liveBody>
        }>(res)
        const context = brandContextOf(res)
        if (context.actor !== 'platform_owner') throw forbidden()
        const connection = await connectionOf(deps.pool, context.brandId, params.connectionId)
        if (connection === null || connection.status === 'revoked')
          throw new AppError(404, 'not_found', 'There is nothing at this address.')
        if (connection.status !== 'connected')
          throw new AppError(
            409,
            'needs_reconnect',
            `${PLATFORM_NAMES[connection.platform]} must be reconnected first.`,
          )
        await verifySecondFactorCode(deps.auth, req, body.code)
        await withBrand(deps.pool, context.brandId, async (client) => {
          await client.query(
            'update app.connection set live = $3, updated_at = now() where id = $1 and brand_id = $2',
            [connection.id, context.brandId, body.live],
          )
          await deps.audit.record(
            {
              action: 'connection.live_changed',
              actor: principalOf(res).userId,
              subject: connection.id,
              brandId: context.brandId,
              outcome: 'success',
              detail: { platform: connection.platform, from: connection.live, to: body.live },
            },
            client,
          )
        })
        res.json({ live: body.live })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/connections/standin',
    access: { kind: 'permission', permission: 'connect_accounts' },
    summary:
      'Connect the recorded stand-in platform (tests and local development only; not found in production)',
    handlers: [
      validate({ params: brandParams, body: standInBody }),
      async (_req, res) => {
        if (!deps.allowStandIn) throw new AppError(404, 'not_found', 'There is nothing at this address.')
        const { body } = inputOf<{ body: z.infer<typeof standInBody> }>(res)
        const brandId = brandContextOf(res).brandId
        const done = await deps.connector.connectStandIn({
          brandId,
          platform: body.platform,
          userId: principalOf(res).userId,
        })
        await deps.audit.record({
          action: 'connection.connected',
          actor: principalOf(res).userId,
          subject: done.connectionId,
          brandId,
          outcome: 'success',
          detail: { platform: done.platform, standIn: true },
        })
        res.status(201).json({ connectionId: done.connectionId, platform: done.platform })
      },
    ],
  })
}
