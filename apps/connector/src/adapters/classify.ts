import type { PublishOutcome } from '@mkt/shared'

// How a platform's answer is read (plan task 7): the same rule for the recorded stand-in and the real backends, so
// what the tests prove about one holds for the other. A send is `accepted` only on a reply that names the post.
export interface HttpReply {
  status: number
  headers: Record<string, string>
  body: unknown
}

// What went wrong when no reply came: `before` means the request never left this host (nothing was sent), `after`
// means it may have reached the platform (the outcome is unknown).
export type NoReply = { failed: 'before' | 'after' }

const BEFORE_SEND = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'])

export async function exchange(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<HttpReply | NoReply> {
  try {
    const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    const text = await res.text()
    let body: unknown = null
    try {
      body = text === '' ? null : JSON.parse(text)
    } catch {
      body = null
    }
    return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body }
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code
    return { failed: code !== undefined && BEFORE_SEND.has(code) ? 'before' : 'after' }
  }
}

export const isNoReply = (r: HttpReply | NoReply): r is NoReply => 'failed' in r

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined

// The platform's own words, kept short; they are shown only on the owner's "Needs you" detail.
export function messageOf(body: unknown): string {
  const error = field(body, 'error')
  const text = field(error, 'message') ?? field(body, 'message') ?? field(error, 'error_user_msg')
  return typeof text === 'string' && text !== '' ? text.slice(0, 300) : 'The platform refused the post.'
}

// Meta's codes for a token that no longer works.
const META_TOKEN_CODES = new Set([102, 190, 463, 467])

export function classifyPublish(
  reply: HttpReply | NoReply,
  pick: (reply: HttpReply) => { postId: string; url: string | null } | null,
): PublishOutcome {
  if (isNoReply(reply)) {
    if (reply.failed === 'before') return { kind: 'not_sent', code: 'unreachable' }
    return { kind: 'unknown', detail: 'no answer after the request was sent' }
  }
  const { status } = reply
  if (status >= 200 && status < 300) {
    const post = pick(reply)
    // A reply that does not name the post is never read as a success.
    return post === null
      ? { kind: 'unknown', detail: 'the reply did not name the post' }
      : { kind: 'accepted', ...post }
  }
  if (status === 401) return { kind: 'auth_lost' }
  if (status === 429) {
    const after = Number(reply.headers['retry-after'])
    return {
      kind: 'not_sent',
      code: 'rate_limit',
      ...(Number.isFinite(after) && after > 0 ? { retryAfterSeconds: Math.ceil(after) } : {}),
    }
  }
  const code = field(field(reply.body, 'error'), 'code')
  if (typeof code === 'number' && META_TOKEN_CODES.has(code)) return { kind: 'auth_lost' }
  if (status === 400 || status === 403 || status === 404 || status === 422) {
    return { kind: 'refused', code: `http_${status}`, message: messageOf(reply.body) }
  }
  return { kind: 'unknown', detail: `status ${status}` }
}
