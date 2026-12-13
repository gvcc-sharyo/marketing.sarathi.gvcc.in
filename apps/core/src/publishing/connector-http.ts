import { signedHeaders } from '@mkt/shared'
import { AppError } from '../errors.ts'
import type { Connected, ConnectorPort } from './connector-port.ts'

// The core's side of the call: signed with the service token (the signature covers the method, path, time and body).
// A failure reaches the caller as a plain error that never repeats what the service said beyond its code.
export function httpConnector(
  url: string,
  secret: string,
  options: { fetch?: typeof fetch; timeoutMs?: number; now?: () => Date } = {},
): ConnectorPort {
  const fetchFn = options.fetch ?? fetch
  const timeout = options.timeoutMs ?? 30_000
  const now = options.now ?? (() => new Date())

  async function call<T>(path: string, body: unknown): Promise<T> {
    const raw = JSON.stringify(body)
    let reply: Response
    try {
      reply = await fetchFn(url.replace(/\/$/, '') + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...signedHeaders(secret, 'POST', path, raw, now()) },
        body: raw,
        signal: AbortSignal.timeout(timeout),
      })
    } catch {
      throw new AppError(503, 'connector_unavailable', 'The connection service could not be reached.')
    }
    const text = await reply.text()
    let json: unknown
    try {
      json = text === '' ? null : JSON.parse(text)
    } catch {
      json = null
    }
    if (reply.ok) return json as T
    const error = (json as { error?: { code?: string; message?: string } } | null)?.error
    throw new AppError(
      reply.status === 404 ? 404 : reply.status === 409 ? 409 : reply.status >= 500 ? 503 : 400,
      error?.code ?? 'connector_failed',
      error?.message ?? 'The connection service could not do that.',
    )
  }

  return {
    startConnect: (i) => call('/v1/connections/start', i),
    finishConnect: (i) => call<Connected>('/v1/connections/finish', i),
    connectStandIn: (i) => call<Connected>('/v1/connections/standin', i),
    revoke: ({ brandId, connectionId }) => call(`/v1/connections/${connectionId}/revoke`, { brandId }),
    publish: (i) => call('/v1/publish', i),
    find: (i) => call('/v1/find', i),
  }
}
