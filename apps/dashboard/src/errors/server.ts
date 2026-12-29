// Passes a screen's or a page's error on to Sentry, from the server only: the address (SENTRY_DSN) never reaches
// the browser, and only the fields built here are sent. Nothing is sent while SENTRY_DSN is unset.
import { z } from 'zod'

const MOST_BYTES = 8192
const MOST_PER_MINUTE = 30
const MOST_FRAMES = 30

const reportSchema = z.object({
  name: z.string(),
  message: z.string(),
  stack: z.string().optional(),
  path: z.string(),
})

export interface Deps {
  dsn?: () => string | undefined
  send?: (url: string, init: RequestInit) => Promise<Response>
  now?: () => number
}

const EMAIL = /[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// A long run of letters and digits together is a key or a token, not a word.
const KEY_LIKE = /(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{15,}/g
const LONG_NUMBER = /\+?\d(?:[ -]?\d){7,}/g

function words(text: string): string {
  return text
    .replace(/(\bhttps?:\/\/[^\s?#]+)[?#]\S*/g, '$1')
    .replace(EMAIL, '[email]')
    .replace(KEY_LIKE, '[id]')
    .replace(LONG_NUMBER, '[number]')
    .slice(0, 300)
}

// The page's address without its query. A business's or report's id stays; a link's token does not.
function place(path: string): string {
  const parts = path.split(/[?#]/, 1)[0]!.slice(0, 300).split('/')
  return parts
    .map((part, i) => {
      if (parts[i - 1] === 'invite' && part) return '[token]'
      if (UUID.test(part)) return part
      if (part.length >= 15 && /\d/.test(part)) return '[token]'
      return part.replace(EMAIL, '[email]')
    })
    .join('/')
}

interface Frame {
  function?: string
  filename: string
  lineno: number
  colno: number
}

// "at name (address:line:column)" in Chrome and Node, "name@address:line:column" in Safari and Firefox. Every
// other line, the words of the error among them, is left out.
function frames(stack: string): Frame[] {
  const found: Frame[] = []
  for (const line of stack.split('\n')) {
    const match =
      /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line) ??
      /^([^@\s]*)@(.+?):(\d+):(\d+)\s*$/.exec(line)
    if (!match) continue
    const [, name, file, lineno, colno] = match
    found.push({
      ...(name ? { function: name.replace(EMAIL, '[email]') } : {}),
      filename: file!.split(/[?#]/, 1)[0]!.replace(EMAIL, '[email]'),
      lineno: Number(lineno),
      colno: Number(colno),
    })
    if (found.length === MOST_FRAMES) break
  }
  return found.reverse() // Sentry wants the oldest call first.
}

interface Found {
  service: 'screens' | 'dashboard'
  name: string
  message: string
  stack: string
  path: string
  host: string | undefined
}

function reporter({ dsn = () => process.env.SENTRY_DSN, send = fetch, now = Date.now }: Deps) {
  let minute = -Infinity
  let count = 0
  return async (found: Found): Promise<void> => {
    try {
      const address = dsn()
      if (!address) return
      if (now() - minute >= 60_000) {
        minute = now()
        count = 0
      }
      if (++count > MOST_PER_MINUTE) return
      const { username: key, origin, pathname } = new URL(address)
      const project = pathname.slice(pathname.lastIndexOf('/') + 1)
      const prefix = pathname.slice(0, pathname.lastIndexOf('/'))
      // The host tells staging from production; anything that is not a plain host name is not used.
      const host = found.host && /^[A-Za-z0-9.:-]{1,64}$/.test(found.host) ? found.host : undefined
      const stack = frames(found.stack)
      const eventId = crypto.randomUUID().replaceAll('-', '')
      const event = {
        event_id: eventId,
        timestamp: now() / 1000,
        platform: found.service === 'screens' ? 'javascript' : 'node',
        level: 'error',
        environment: host ?? 'dashboard',
        tags: { service: found.service },
        ...(host ? { request: { url: `https://${host}${place(found.path)}` } } : {}),
        transaction: place(found.path),
        exception: {
          values: [
            {
              type: words(found.name),
              value: words(found.message),
              ...(stack.length ? { stacktrace: { frames: stack } } : {}),
            },
          ],
        },
      }
      const envelope = [
        { event_id: eventId, sent_at: new Date(now()).toISOString() },
        { type: 'event' },
        event,
      ]
      await send(`${origin}${prefix}/api/${project}/envelope/`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-sentry-envelope',
          'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${key}, sentry_client=mkt-dashboard/1.0`,
        },
        body: envelope.map((line) => JSON.stringify(line)).join('\n'),
        signal: AbortSignal.timeout(3000),
      })
    } catch {
      // Sentry being unreachable, or a bad address, must never break a page.
    }
  }
}

// Only a page of this site may send a report.
function fromOwnPage(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'
  const origin = headers.get('origin')
  try {
    return origin !== null && new URL(origin).host === headers.get('host')
  } catch {
    return false
  }
}

async function readAtMost(request: Request, most: number): Promise<string | null> {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > most) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}

// The route the screens post to (app/report-error/route.ts). It answers the same whether or not Sentry took it.
export function createReportHandler(deps: Deps = {}) {
  const tell = reporter(deps)
  return async (request: Request): Promise<Response> => {
    const answer = (status: number) => new Response(null, { status })
    if (!fromOwnPage(request.headers)) return answer(403)
    const body = await readAtMost(request, MOST_BYTES)
    if (body === null) return answer(413)
    let value: unknown
    try {
      value = JSON.parse(body)
    } catch {
      return answer(400)
    }
    const report = reportSchema.safeParse(value)
    if (!report.success) return answer(400)
    const host = request.headers.get('host') ?? undefined
    await tell({ service: 'screens', stack: '', ...report.data, host })
    return answer(204)
  }
}

// For failures while the server draws a page (src/instrumentation.ts). Of the request only the path and the host
// are used.
export function createServerErrorReporter(deps: Deps = {}) {
  const tell = reporter(deps)
  return (
    error: unknown,
    request: { path: string; headers: Record<string, string | string[] | undefined> },
  ): Promise<void> => {
    const known = error instanceof Error ? error : undefined
    const host = request.headers.host
    return tell({
      service: 'dashboard',
      name: known?.name ?? 'Error',
      message: known?.message ?? String(error),
      stack: known?.stack ?? '',
      path: request.path,
      host: typeof host === 'string' ? host : undefined,
    })
  }
}
