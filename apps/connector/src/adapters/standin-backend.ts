import type { AdapterPlatform, FindOutcome, PublishOutcome } from '@mkt/shared'
import { classifyPublish, exchange, isNoReply, type HttpReply } from './classify.ts'
import type { ChannelBackend, ConnectResult, FindInput, RefreshResult, SendInput } from './types.ts'

// The backend for a stand-in connection (plan task 7): a client of the recorded stand-in platform over real HTTP, with
// real timeouts and status codes, reading answers with the same classifier as the real backends.
export interface StandInBackendOptions {
  baseUrl: string
  platform: AdapterPlatform
  fetch?: typeof fetch
  // How long a send waits for an answer before the outcome is "unknown" (default 1500 ms).
  timeoutMs?: number
}

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined

export function createStandInBackend(options: StandInBackendOptions): ChannelBackend {
  const fetchFn = options.fetch ?? fetch
  const timeout = options.timeoutMs ?? 1500
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    exchange(
      fetchFn,
      options.baseUrl + path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      },
      timeout,
    )

  return {
    authorizeUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL('/oauth/authorize', options.baseUrl)
      url.searchParams.set('state', state)
      url.searchParams.set('code_challenge', codeChallenge)
      url.searchParams.set('redirect_uri', redirectUri)
      return url.toString()
    },
    async exchangeCode({ code, verifier, redirectUri }): Promise<ConnectResult> {
      const reply = await post('/oauth/token', {
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      })
      const body = isNoReply(reply) ? null : reply.body
      if (isNoReply(reply) || reply.status !== 200) throw new Error('the platform did not accept the code')
      return {
        tokens: {
          accessToken: String(field(body, 'access_token')),
          refreshToken: String(field(body, 'refresh_token')),
          expiresAt: new Date(Date.now() + Number(field(body, 'expires_in') ?? 3600) * 1000).toISOString(),
        },
        accountId: String(field(body, 'account_id')),
        accountName: String(field(body, 'account_name')),
        scopes: String(field(body, 'scope') ?? '')
          .split(' ')
          .filter(Boolean),
      }
    },
    async refresh({ tokens }): Promise<RefreshResult> {
      if (tokens.refreshToken === null)
        return { kind: 'refused', reason: 'There is no way to renew this connection.' }
      const reply = await post('/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
      })
      if (isNoReply(reply)) throw new Error('the platform could not be reached')
      if (reply.status !== 200)
        return { kind: 'refused', reason: 'The platform no longer accepts this connection.' }
      return {
        kind: 'refreshed',
        tokens: {
          accessToken: String(field(reply.body, 'access_token')),
          refreshToken: String(field(reply.body, 'refresh_token')),
          expiresAt: new Date(
            Date.now() + Number(field(reply.body, 'expires_in') ?? 3600) * 1000,
          ).toISOString(),
        },
      }
    },
    async revoke({ tokens }) {
      const reply = await post('/oauth/revoke', { token: tokens.accessToken })
      return { confirmed: !isNoReply(reply) && reply.status === 200 }
    },
    async publish(input: SendInput): Promise<PublishOutcome> {
      const reply = await post(
        `/${options.platform}/posts`,
        {
          text: input.command.text,
          alt_text: input.command.altText,
          media_base64: input.media === null ? undefined : input.media.bytes.toString('base64'),
        },
        { authorization: `Bearer ${input.tokens.accessToken}`, 'idempotency-key': input.idempotencyKey },
      )
      return classifyPublish(reply, (r: HttpReply) => {
        const id = field(r.body, 'id')
        const url = field(r.body, 'url')
        return typeof id === 'string' && id !== ''
          ? { postId: id, url: typeof url === 'string' ? url : null }
          : null
      })
    },
    async find(input: FindInput): Promise<FindOutcome> {
      const reply = await exchange(
        fetchFn,
        `${options.baseUrl}/${options.platform}/posts?since=${encodeURIComponent(input.since.toISOString())}`,
        { method: 'GET', headers: { authorization: `Bearer ${input.tokens.accessToken}` } },
        timeout,
      )
      if (isNoReply(reply)) return { kind: 'cannot_tell' }
      if (reply.status === 401) return { kind: 'auth_lost' }
      const data = field(reply.body, 'data')
      if (reply.status !== 200 || !Array.isArray(data)) return { kind: 'cannot_tell' }
      const same = data.find((p) => field(p, 'text') === input.command.text)
      if (same !== undefined) {
        const url = field(same, 'url')
        return { kind: 'found', postId: String(field(same, 'id')), url: typeof url === 'string' ? url : null }
      }
      return { kind: 'not_found', platformHealthy: true }
    },
  }
}
