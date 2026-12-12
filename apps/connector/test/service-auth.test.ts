import { describe, expect, it } from 'vitest'
import { createConnectorApp, listen } from '../src/server.ts'
import { signedHeaders } from '../src/service-auth.ts'
import { createLog } from '../src/logger.ts'

const SECRET = 'connector-secret-'.padEnd(48, 'c')
const NOW = new Date('2026-12-12T10:00:00Z')

async function withServer<T>(work: (url: string) => Promise<T>): Promise<T> {
  const lines: string[] = []
  const app = createConnectorApp({ secret: SECRET, log: createLog((l) => lines.push(l)), now: () => NOW })
  const server = await listen(app, 0, '127.0.0.1')
  try {
    return await work(server.url)
  } finally {
    await server.stop()
  }
}

const call = (url: string, headers: Record<string, string>, path = '/health', method = 'GET', body = '') =>
  fetch(url + path, { method, headers, body: body === '' ? undefined : body })

describe('the service token', () => {
  it('accepts a signed call and answers /health', async () => {
    await withServer(async (url) => {
      const reply = await call(url, signedHeaders(SECRET, 'GET', '/health', '', NOW))
      expect(reply.status).toBe(200)
      expect(await reply.json()).toEqual({ ok: true })
    })
  })

  it('refuses an unsigned, wrongly signed, other-path, changed-body or 61-second-old call with a bare 401', async () => {
    await withServer(async (url) => {
      const old = new Date(NOW.getTime() - 61_000)
      const cases: Array<[string, Response]> = [
        ['unsigned', await call(url, {})],
        ['wrong secret', await call(url, signedHeaders('x'.repeat(48), 'GET', '/health', '', NOW))],
        ['other path', await call(url, signedHeaders(SECRET, 'GET', '/other', '', NOW))],
        ['stale', await call(url, signedHeaders(SECRET, 'GET', '/health', '', old))],
        [
          'future',
          await call(url, signedHeaders(SECRET, 'GET', '/health', '', new Date(NOW.getTime() + 120_000))),
        ],
        [
          'changed body',
          await call(
            url,
            signedHeaders(SECRET, 'POST', '/health', '{"a":1}', NOW),
            '/health',
            'POST',
            '{"a":2}',
          ),
        ],
        ['not a number', await call(url, { 'x-ts': 'abc', 'x-sig': 'abc' })],
      ]
      for (const [name, reply] of cases) {
        expect([name, reply.status]).toEqual([name, 401])
        expect(await reply.text()).toBe('{}')
      }
      // 60 seconds old is still inside the window.
      const edge = await call(
        url,
        signedHeaders(SECRET, 'GET', '/health', '', new Date(NOW.getTime() - 60_000)),
      )
      expect(edge.status).toBe(200)
    })
  })
})
