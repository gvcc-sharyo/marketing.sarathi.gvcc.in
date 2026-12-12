import { createHash, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// A small platform that exists only to be talked to by tests, the browser stack and local development (plan task 7,
// R151): it records every request in order (the "recorded" part), gives each idempotency key one post, and misbehaves
// on a script, so the failure cases can be driven. In memory. It is never started by the service itself.

export type Behaviour =
  | 'accept'
  | 'refuse'
  | 'rate_limit'
  | 'timeout_before_accept'
  | 'timeout_after_accept'
  | 'drop_after_accept'
  | 'revoke_token'
  | 'slow'

export interface LedgerRequest {
  n: number
  method: string
  path: string
  // 'duplicate' when an idempotency key had been used before.
  note: string | null
}
export interface StandInPost {
  id: string
  platform: string
  text: string
  altText: string
  mediaSha256: string | null
  idempotencyKey: string
  createdAt: string
}
export interface Ledger {
  requests: LedgerRequest[]
  posts: StandInPost[]
  duplicates: number
  revocations: number
}

export interface StandInPlatform {
  url: string
  port: number
  ledger(): Ledger
  script(...behaviours: Behaviour[]): void
  reset(): void
  stop(): Promise<void>
}

const SLOW_MS = 250
const LATE_ANSWER_MS = 2500

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString('utf8')
  if (text === '') return {}
  if ((req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded'))
    return Object.fromEntries(new URLSearchParams(text))
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return {}
  }
}

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

export async function createStandInPlatform(options: { port?: number } = {}): Promise<StandInPlatform> {
  let requests: LedgerRequest[] = []
  let posts: StandInPost[] = []
  let duplicates = 0
  let revocations = 0
  let queue: Behaviour[] = []
  let counter = 0
  const byKey = new Map<string, StandInPost>()
  const accessTokens = new Set<string>()
  const refreshTokens = new Set<string>()
  const pending = new Set<NodeJS.Timeout>()

  const record = (req: IncomingMessage, note: string | null = null) => {
    requests.push({
      n: requests.length + 1,
      method: req.method ?? '',
      path: (req.url ?? '').split('?')[0]!,
      note,
    })
  }
  const later = (ms: number, work: () => void) => {
    const timer = setTimeout(() => {
      pending.delete(timer)
      work()
    }, ms)
    pending.add(timer)
  }
  const bearer = (req: IncomingMessage) => (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://stand-in.invalid')
    const parts = url.pathname.split('/').filter(Boolean)
    if (url.pathname === '/_ledger' && req.method === 'GET') return json(res, 200, ledger())
    if (url.pathname === '/_script' && req.method === 'POST') {
      const body = await readBody(req)
      queue.push(...((body.behaviours as Behaviour[] | undefined) ?? []))
      return json(res, 200, { queued: queue.length })
    }
    if (url.pathname === '/_reset' && req.method === 'POST') {
      reset()
      return json(res, 200, {})
    }
    record(req)

    // A browser arrives by GET (the Connect button), a test by POST: the same answer.
    if (url.pathname === '/oauth/authorize' && (req.method === 'POST' || req.method === 'GET')) {
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readBody(req)
      const back = new URL(String(body.redirect_uri))
      back.searchParams.set('code', `code-${randomUUID()}`)
      back.searchParams.set('state', String(body.state ?? ''))
      res.writeHead(302, { location: back.toString() })
      return res.end()
    }
    if (url.pathname === '/oauth/token' && req.method === 'POST') {
      const body = await readBody(req)
      if (body.grant_type === 'refresh_token') {
        // A refresh token works once: the answer carries the next one.
        if (!refreshTokens.delete(String(body.refresh_token)))
          return json(res, 400, { error: 'invalid_grant' })
      } else if (!String(body.code ?? '').startsWith('code-'))
        return json(res, 400, { error: 'invalid_grant' })
      counter += 1
      const access = `access-${counter}-${randomUUID()}`
      const refresh = `refresh-${counter}-${randomUUID()}`
      accessTokens.add(access)
      refreshTokens.add(refresh)
      return json(res, 200, {
        access_token: access,
        refresh_token: refresh,
        expires_in: 3600,
        account_id: 'standin-account',
        account_name: 'Stand-in account',
        scope: 'publish',
      })
    }
    if (url.pathname === '/oauth/revoke' && req.method === 'POST') {
      const body = await readBody(req)
      accessTokens.delete(String(body.token))
      refreshTokens.delete(String(body.token))
      revocations += 1
      return json(res, 200, {})
    }

    const platform = parts[0]
    if (platform !== undefined && parts[1] === 'posts') {
      if (!accessTokens.has(bearer(req)))
        return json(res, 401, { error: { message: 'token is not valid', code: 190 } })
      if (req.method === 'GET') {
        const since = Date.parse(url.searchParams.get('since') ?? '') || 0
        return json(res, 200, {
          data: posts
            .filter((p) => p.platform === platform && Date.parse(p.createdAt) >= since)
            .map((p) => ({ ...p, url: `https://stand-in.invalid/${p.id}` })),
        })
      }
      if (req.method === 'POST') return publish(req, res, platform)
    }
    return json(res, 404, { error: { message: 'not found' } })
  }

  async function publish(req: IncomingMessage, res: ServerResponse, platform: string) {
    const body = await readBody(req)
    const key = String(req.headers['idempotency-key'] ?? '')
    const behaviour = queue.shift() ?? 'accept'
    if (behaviour === 'refuse')
      return json(res, 400, { error: { message: 'The post was refused by the stand-in.' } })
    if (behaviour === 'rate_limit')
      return json(res, 429, { error: { message: 'slow down' } }, { 'retry-after': '30' })
    if (behaviour === 'revoke_token') {
      accessTokens.clear()
      refreshTokens.clear()
      return json(res, 401, { error: { message: 'token revoked', code: 190 } })
    }
    if (behaviour === 'timeout_before_accept') return // the request is held, nothing is recorded
    const first = byKey.get(key)
    if (first !== undefined) {
      duplicates += 1
      requests[requests.length - 1]!.note = 'duplicate'
      return json(res, 200, { id: first.id, url: `https://stand-in.invalid/${first.id}`, duplicate: true })
    }
    const media = typeof body.media_base64 === 'string' ? Buffer.from(body.media_base64, 'base64') : null
    const post: StandInPost = {
      id: `post-${posts.length + 1}-${randomUUID().slice(0, 8)}`,
      platform,
      text: String(body.text ?? ''),
      altText: String(body.alt_text ?? ''),
      mediaSha256: media === null ? null : createHash('sha256').update(media).digest('hex'),
      idempotencyKey: key,
      createdAt: new Date().toISOString(),
    }
    posts.push(post)
    if (key !== '') byKey.set(key, post)
    const answer = () => json(res, 200, { id: post.id, url: `https://stand-in.invalid/${post.id}` })
    if (behaviour === 'timeout_after_accept') return later(LATE_ANSWER_MS, answer)
    if (behaviour === 'drop_after_accept') return void req.socket.destroy()
    if (behaviour === 'slow') return later(SLOW_MS, answer)
    answer()
  }

  const ledger = (): Ledger => ({
    requests: requests.map((r) => ({ ...r })),
    posts: posts.map((p) => ({ ...p })),
    duplicates,
    revocations,
  })
  function reset() {
    requests = []
    posts = []
    duplicates = 0
    revocations = 0
    queue = []
    byKey.clear()
    accessTokens.clear()
    refreshTokens.clear()
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) json(res, 500, { error: { message: 'stand-in failure' } })
    })
  })
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    ledger,
    script: (...behaviours) => void queue.push(...behaviours),
    reset,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        for (const timer of pending) clearTimeout(timer)
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      }),
  }
}
