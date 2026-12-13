import { createHash } from 'node:crypto'
import { withBrand, type Pool } from '@mkt/db'
import {
  MEDIA_ADDRESS_MINUTES,
  hasAdapter,
  mediaAddress,
  mediaSecretOf,
  preparedCommandSchema,
  type AdapterPlatform,
  type FindOutcome,
  type PreparedCommand,
  type PublishOutcome,
} from '@mkt/shared'
import { Router } from 'express'
import { z } from 'zod'
import { NotEnabledError, type ChannelBackend, type MediaBytes } from './adapters/types.ts'
import type { ConnectorConfig } from './config.ts'
import { ConnectError, type Connections } from './connections.ts'
import type { Log } from './logger.ts'
import { bodyOf } from './service-auth.ts'
import type { TokenStore, Tokens } from './token-store.ts'

// The publish and find commands (plan task 9): by action id only. The connection service reads the frozen send from
// the outbox itself (select only), decrypts the tokens in memory for the one call, and answers with an outcome. A
// command cannot name a destination, a text or an address, and no answer carries a token.

export class CommandError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'CommandError'
    this.status = status
    this.code = code
  }
}

export interface CommandDeps {
  pool: Pool
  config: Pick<ConnectorConfig, 'allowStandIn' | 'publicOrigin' | 'connectorSecret'>
  tokens: TokenStore
  backendOf: (mode: 'real' | 'standin', platform: AdapterPlatform) => ChannelBackend
  connections: Connections
  now: () => Date
  log: Log
}

interface Loaded {
  command: PreparedCommand
  idempotencyKey: string
  platform: AdapterPlatform
  connection: { id: string; mode: 'real' | 'standin'; accountId: string; live: boolean }
  tokens: Tokens
  media: MediaBytes | null
  since: Date
}

export function createCommands(deps: CommandDeps) {
  // Everything one call needs is read in one short transaction; the platform is called after it ends.
  async function load(brandId: string, actionId: string, wanted: 'submitted' | 'unknown'): Promise<Loaded> {
    return withBrand(deps.pool, brandId, async (client) => {
      const found = await client.query<{
        kind: string
        state: string
        command: unknown
        idempotency_key: string
        connection_id: string | null
        platform: string | null
        submitted_at: Date | null
        scheduled_at: Date | null
      }>(
        `select kind, state, command, idempotency_key, connection_id, platform, submitted_at, scheduled_at
         from app.outbox_action where id = $1 and brand_id = $2`,
        [actionId, brandId],
      )
      const action = found.rows[0]
      if (action === undefined) throw new CommandError(404, 'not_found', 'That action was not found.')
      if (action.kind !== 'publish' || action.state !== wanted)
        throw new CommandError(409, 'wrong_state', 'That action is not in a state that can be sent.')
      const parsed = preparedCommandSchema.safeParse(action.command)
      if (!parsed.success) throw new CommandError(409, 'bad_command', 'That action holds no valid send.')
      const command = parsed.data
      if (!hasAdapter(command.platform) || action.platform !== command.platform)
        throw new CommandError(409, 'platform_mismatch', 'That action names another platform.')
      const conn = await client.query<{
        id: string
        mode: 'real' | 'standin'
        platform: string
        status: string
        account_id: string
        live: boolean
      }>(
        'select id, mode, platform, status, account_id, live from app.connection where id = $1 and brand_id = $2',
        [action.connection_id, brandId],
      )
      const connection = conn.rows[0]
      if (connection === undefined || connection.status !== 'connected')
        throw new CommandError(409, 'no_connection', 'There is no working connection for this channel.')
      if (connection.platform !== command.platform)
        throw new CommandError(409, 'platform_mismatch', 'The connection is for another platform.')
      const tokens = await deps.tokens.read(client, brandId, connection.id)
      if (tokens === null)
        throw new CommandError(409, 'no_connection', 'There is no working connection for this channel.')
      let media: MediaBytes | null = null
      if (command.media !== null) {
        const row = await client.query<{ bytes: Buffer; mime: 'image/png' | 'image/jpeg' }>(
          'select bytes, mime from app.post_media where brand_id = $1 and sha256 = $2',
          [brandId, command.media.sha256],
        )
        const stored = row.rows[0]
        if (stored === undefined)
          throw new CommandError(409, 'no_media', 'The picture of this post is missing.')
        // What is sent is what was frozen: the bytes must still be the ones whose hash the send names.
        if (createHash('sha256').update(stored.bytes).digest('hex') !== command.media.sha256)
          throw new CommandError(409, 'media_mismatch', 'The picture of this post has changed.')
        media = { mime: stored.mime, bytes: stored.bytes, sha256: command.media.sha256 }
      }
      const base = action.submitted_at ?? action.scheduled_at ?? deps.now()
      return {
        command,
        idempotencyKey: action.idempotency_key,
        platform: command.platform,
        connection: {
          id: connection.id,
          mode: connection.mode,
          accountId: connection.account_id,
          live: connection.live,
        },
        tokens,
        media,
        since: new Date(base.getTime() - 10 * 60_000),
      }
    })
  }

  async function publish(input: { brandId: string; actionId: string }): Promise<PublishOutcome> {
    const loaded = await load(input.brandId, input.actionId, 'submitted')
    const mediaUrl =
      loaded.media === null
        ? null
        : `${deps.config.publicOrigin}/api/v1/media/${mediaAddress({
            brandId: input.brandId,
            sha256: loaded.media.sha256,
            expiresAt: new Date(deps.now().getTime() + MEDIA_ADDRESS_MINUTES * 60_000),
            secret: mediaSecretOf(deps.config.connectorSecret),
          })}`
    const outcome = await deps
      .backendOf(loaded.connection.mode, loaded.platform as AdapterPlatform)
      .publish({
        tokens: loaded.tokens,
        accountId: loaded.connection.accountId,
        command: loaded.command,
        idempotencyKey: loaded.idempotencyKey,
        media: loaded.media,
        mediaUrl,
        connectionLive: loaded.connection.live,
      })
      .catch((error: unknown): PublishOutcome => {
        // Anything thrown after the request may have left is an unknown outcome, never a certain failure.
        deps.log('publish_threw', { brandId: input.brandId, actionId: input.actionId }, error)
        return { kind: 'unknown', detail: 'the send failed unexpectedly' }
      })
    if (outcome.kind === 'auth_lost')
      await deps.connections.markNeedsReconnect(
        input.brandId,
        loaded.connection.id,
        'The platform no longer accepts this connection.',
      )
    deps.log('publish_outcome', {
      brandId: input.brandId,
      actionId: input.actionId,
      status: outcome.kind,
      platform: loaded.platform,
    })
    return outcome
  }

  async function find(input: { brandId: string; actionId: string }): Promise<FindOutcome> {
    const loaded = await load(input.brandId, input.actionId, 'unknown')
    const outcome = await deps
      .backendOf(loaded.connection.mode, loaded.platform as AdapterPlatform)
      .find({
        tokens: loaded.tokens,
        accountId: loaded.connection.accountId,
        command: loaded.command,
        since: loaded.since,
      })
      .catch((error: unknown): FindOutcome => {
        deps.log('find_threw', { brandId: input.brandId, actionId: input.actionId }, error)
        return { kind: 'cannot_tell' }
      })
    if (outcome.kind === 'auth_lost')
      await deps.connections.markNeedsReconnect(
        input.brandId,
        loaded.connection.id,
        'The platform no longer accepts this connection.',
      )
    return outcome
  }

  return { publish, find }
}

export type Commands = ReturnType<typeof createCommands>

const ids = z.strictObject({ brandId: z.uuid(), actionId: z.uuid() })
const platformSchema = z.enum(['instagram', 'facebook', 'linkedin'])
const startBody = z.strictObject({
  brandId: z.uuid(),
  platform: platformSchema,
  userId: z.uuid(),
  redirectUri: z.url(),
  mode: z.enum(['real', 'standin']).optional(),
})
const finishBody = z.strictObject({
  state: z.string().min(1).max(200),
  code: z.string().min(1).max(2000),
  userId: z.uuid(),
})
const standInBody = z.strictObject({ brandId: z.uuid(), platform: platformSchema, userId: z.uuid() })
const revokeBody = z.strictObject({ brandId: z.uuid() })

// The routes, behind the service token. A request body that carries anything beyond the ids is refused, so the core
// cannot tell the service where to send or what to say.
export function mountCommandRoutes(
  router: Router,
  commands: Commands,
  connections: Connections,
  log: Log,
): void {
  const run =
    <S extends z.ZodType>(
      schema: S,
      work: (body: z.infer<S>, params: Record<string, string>) => Promise<unknown>,
    ) =>
    async (req: import('express').Request, res: import('express').Response) => {
      const parsed = schema.safeParse(bodyOf(req))
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'bad_request', message: 'The request is not valid.' } })
        return
      }
      try {
        res.json(await work(parsed.data, req.params as Record<string, string>))
      } catch (error) {
        if (error instanceof CommandError || error instanceof ConnectError) {
          const status = error instanceof CommandError ? error.status : error.code === 'not_found' ? 404 : 400
          res.status(status).json({ error: { code: error.code, message: error.message } })
          return
        }
        if (error instanceof NotEnabledError) {
          res
            .status(409)
            .json({ error: { code: 'not_enabled', message: 'That channel is not switched on yet.' } })
          return
        }
        log('command_failed', {}, error)
        res
          .status(500)
          .json({ error: { code: 'failed', message: 'The connection service could not do that.' } })
      }
    }
  router.post(
    '/v1/publish',
    run(ids, (b) => commands.publish(b)),
  )
  router.post(
    '/v1/find',
    run(ids, (b) => commands.find(b)),
  )
  router.post(
    '/v1/connections/start',
    run(startBody, (b) => connections.startConnect(b)),
  )
  router.post(
    '/v1/connections/finish',
    run(finishBody, (b) => connections.finishConnect(b)),
  )
  router.post(
    '/v1/connections/standin',
    run(standInBody, (b) => connections.connectStandIn(b)),
  )
  router.post(
    '/v1/connections/:id/revoke',
    run(revokeBody, (b, p) => {
      if (!z.uuid().safeParse(p.id).success)
        throw new CommandError(404, 'not_found', 'That connection was not found.')
      return connections.revoke({ brandId: b.brandId, connectionId: p.id! })
    }),
  )
  router.post(
    '/v1/connections/refresh-due',
    run(z.strictObject({}), () => connections.refreshDue()),
  )
}
