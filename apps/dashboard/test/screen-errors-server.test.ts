import { describe, expect, it, vi } from 'vitest'
import { createReportHandler, createServerErrorReporter } from '../src/errors/server'

// A made-up key, built so that the secret scan does not take it for a real one.
const KEY = 'ab'.repeat(16)
const DSN = `https://${KEY}@o123.ingest.de.sentry.io/4242`
const HOST = 'stg.example.test'

// What would have gone to Sentry: the address, the key header and the event itself.
interface Sent {
  event_id: string
  environment: string
  request: { url: string }
  exception: { values: Array<{ type: string; value: string; stacktrace: { frames: object[] } }> }
}

function sentry(status = 200) {
  const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => new Response(null, { status }),
  )
  const event = (n = 0) => JSON.parse(String(send.mock.calls[n]![1].body).split('\n')[2]!) as Sent
  return { send, event }
}

function post(body: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }): Request {
  return new Request(`http://${HOST}/report-error`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: HOST, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const report = {
  name: 'TypeError',
  message: 'Cannot read properties of undefined',
  stack:
    'TypeError: Cannot read properties of undefined\n' +
    '    at Shop (https://stg.example.test/_next/static/chunks/app.js?v=9:10:22)\n' +
    '    at https://stg.example.test/_next/static/chunks/main.js:3:5',
  path: '/b/6c77c301-7cb4-4c81-8551-1a0fbe6dce41/order',
}

describe('an error reported by a screen', () => {
  it('goes to Sentry with its place in the code, and nothing else', async () => {
    const { send, event } = sentry()
    const handle = createReportHandler({ dsn: () => DSN, send })

    expect((await handle(post(report))).status).toBe(204)

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0]).toBe('https://o123.ingest.de.sentry.io/api/4242/envelope/')
    expect(send.mock.calls[0]![1].headers).toMatchObject({
      'x-sentry-auth': expect.stringContaining(`sentry_key=${KEY}`),
    })
    expect(event()).toMatchObject({
      platform: 'javascript',
      environment: HOST,
      tags: { service: 'screens' },
      request: { url: `https://${HOST}${report.path}` },
      exception: { values: [{ type: 'TypeError', value: 'Cannot read properties of undefined' }] },
    })
    // Sentry wants the oldest call first, and the query string of a script address is dropped.
    expect(event().exception.values[0]!.stacktrace.frames).toEqual([
      { filename: 'https://stg.example.test/_next/static/chunks/main.js', lineno: 3, colno: 5 },
      {
        function: 'Shop',
        filename: 'https://stg.example.test/_next/static/chunks/app.js',
        lineno: 10,
        colno: 22,
      },
    ])
    expect(event().event_id).toMatch(/^[0-9a-f]{32}$/)
    expect(event()).not.toHaveProperty('user')
  })

  it('reads the frames a Safari or Firefox browser writes', async () => {
    const { send, event } = sentry()
    const handle = createReportHandler({ dsn: () => DSN, send })
    await handle(
      post({ ...report, stack: 'Shop@https://stg.example.test/a.js:1:2\n@https://x.test/b.js:4:6' }),
    )
    expect(event().exception.values[0]!.stacktrace.frames).toEqual([
      { filename: 'https://x.test/b.js', lineno: 4, colno: 6 },
      { function: 'Shop', filename: 'https://stg.example.test/a.js', lineno: 1, colno: 2 },
    ])
  })

  it('takes email addresses, numbers, keys and link tokens out of the words and the address', async () => {
    const { send, event } = sentry()
    const handle = createReportHandler({ dsn: () => DSN, send })
    await handle(
      post({
        name: 'Error',
        message:
          'No row for asha@example.com or 9876543210, key rzp_test_AbC123xyz456QRS at https://x.test/p?email=a%40b.com#frag',
        path: '/invite/Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZg?next=/b#t=1',
      }),
    )
    const sent = String(send.mock.calls[0]![1].body)
    for (const secret of [
      'asha@',
      '9876543210',
      'AbC123xyz456QRS',
      'a%40b.com',
      'frag',
      'Zm9vYmFy',
      'next=',
    ]) {
      expect(sent).not.toContain(secret)
    }
    expect(event().exception.values[0]!.value).toBe(
      'No row for [email] or [number], key [id] at https://x.test/p',
    )
    expect(event().request.url).toBe(`https://${HOST}/invite/[token]`)
  })

  it('keeps the words short', async () => {
    const { send, event } = sentry()
    const handle = createReportHandler({ dsn: () => DSN, send })
    await handle(post({ name: 'Error', message: 'a '.repeat(2000), path: '/' }))
    expect(event().exception.values[0]!.value.length).toBeLessThanOrEqual(300)
  })

  it('is accepted and dropped when no Sentry address is set', async () => {
    const { send } = sentry()
    const handle = createReportHandler({ dsn: () => '', send })
    expect((await handle(post(report))).status).toBe(204)
    expect(send).not.toHaveBeenCalled()
  })

  it('is refused from another site', async () => {
    const { send } = sentry()
    const handle = createReportHandler({ dsn: () => DSN, send })
    expect((await handle(post(report, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403)
    expect((await handle(post(report, { origin: 'https://elsewhere.test' }))).status).toBe(403)
    expect((await handle(post(report, {}))).status).toBe(403)
    expect(send).not.toHaveBeenCalled()
  })

  it('is taken from a browser that names only its origin', async () => {
    const { send } = sentry()
    const handle = createReportHandler({ dsn: () => DSN, send })
    expect((await handle(post(report, { origin: `https://${HOST}` }))).status).toBe(204)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('is refused when too big or not a report', async () => {
    const { send } = sentry()
    const handle = createReportHandler({ dsn: () => DSN, send })
    expect((await handle(post({ ...report, stack: 'x'.repeat(20_000) }))).status).toBe(413)
    expect((await handle(post('not json'))).status).toBe(400)
    expect((await handle(post({ message: 5 }))).status).toBe(400)
    expect(send).not.toHaveBeenCalled()
  })

  it('stops passing reports on after thirty in a minute, then starts again', async () => {
    const { send } = sentry()
    let now = 0
    const handle = createReportHandler({ dsn: () => DSN, send, now: () => now })
    for (let i = 0; i < 40; i++) await handle(post(report))
    expect(send).toHaveBeenCalledTimes(30)
    now = 61_000
    await handle(post(report))
    expect(send).toHaveBeenCalledTimes(31)
  })

  it('still answers when Sentry cannot be reached', async () => {
    const handle = createReportHandler({
      dsn: () => DSN,
      send: async () => {
        throw new Error('network down')
      },
    })
    expect((await handle(post(report))).status).toBe(204)
  })
})

describe('an error while the server draws a page', () => {
  it('goes to Sentry with the same things removed, and none of the request headers', async () => {
    const { send, event } = sentry()
    const tell = createServerErrorReporter({ dsn: () => DSN, send })
    const error = new Error('Failed for asha@example.com')

    await tell(error, {
      path: '/invite/Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZg?x=1',
      headers: { host: HOST, cookie: 'session=abc', authorization: 'Bearer s3cr3t' },
    })

    expect(event()).toMatchObject({
      tags: { service: 'dashboard' },
      environment: HOST,
      request: { url: `https://${HOST}/invite/[token]` },
      exception: { values: [{ type: 'Error', value: 'Failed for [email]' }] },
    })
    expect(event().exception.values[0]!.stacktrace.frames.length).toBeGreaterThan(0)
    const sent = String(send.mock.calls[0]![1].body)
    expect(sent).not.toContain('session=abc')
    expect(sent).not.toContain('s3cr3t')
  })

  it('never throws, whatever was thrown', async () => {
    const { send, event } = sentry()
    const tell = createServerErrorReporter({ dsn: () => DSN, send })
    await tell('plain words', { path: '/', headers: {} })
    expect(event().exception.values[0]).toMatchObject({ type: 'Error', value: 'plain words' })
    expect(event().environment).toBe('dashboard')
  })
})
