import { describe, expect, it } from 'vitest'
import type { Fetched, SiteDeps } from '../src/photo-import.ts'
import { crawlSite, type CrawlDeps } from '../src/report/crawl.ts'

const reply = (over: Partial<Fetched> = {}): Fetched => ({
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8' },
  body: Buffer.from('<html><head><title>Home</title></head><body><h1>Hi</h1></body></html>'),
  truncated: false,
  ...over,
})
const html = (body: string, over: Partial<Fetched> = {}) =>
  reply({ body: Buffer.from(`<html><head><title>T</title></head><body>${body}</body></html>`), ...over })
const text = (body: string, type = 'text/plain') =>
  reply({ headers: { 'content-type': type }, body: Buffer.from(body) })
const redirect = (to: string, status = 301) =>
  reply({ status, headers: { location: to }, body: Buffer.alloc(0) })

function site(
  routes: Record<string, Fetched>,
  dns: Record<string, string[]> = {},
  probe: { status: number; location: string | null } = { status: 301, location: 'https://example.com/' },
) {
  const calls: string[] = []
  const sleeps: number[] = []
  const siteDeps: SiteDeps = {
    resolve: async (host) => dns[host] ?? ['93.184.216.34'],
    transport: {
      async get(url) {
        calls.push(url.href)
        return routes[url.href] ?? reply({ status: 404, body: Buffer.alloc(0) })
      },
    },
  }
  const deps: CrawlDeps = {
    ...siteDeps,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    httpProbe: async () => probe,
  }
  return { deps, calls, sleeps }
}
const OPTS = { maxPages: 25, deadlineMs: 180_000 }

const links = (n: number) => Array.from({ length: n }, (_, i) => `<a href="/p${i}">p${i}</a>`).join('')

describe('crawlSite', () => {
  it('reads a healthy site: home, robots, sitemap, llms.txt and pages from the sitemap', async () => {
    const { deps, calls } = site({
      'https://example.com/': html('<a href="/about">About</a>'),
      'https://example.com/robots.txt': text(
        'User-agent: *\nDisallow:\nSitemap: https://example.com/sitemap.xml\n',
      ),
      'https://example.com/sitemap.xml': text(
        '<urlset><url><loc>https://example.com/</loc></url><url><loc>https://example.com/about</loc></url></urlset>',
        'application/xml',
      ),
      'https://example.com/llms.txt': text('# Example'),
      'https://example.com/about': html('about'),
    })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.failure).toBeNull()
    expect(r.pages.map((p) => p.url)).toEqual(['https://example.com/', 'https://example.com/about'])
    expect(r.home?.url).toBe('https://example.com/')
    expect(r.robots.present).toBe(true)
    expect(r.sitemapUrls).toEqual(['https://example.com/', 'https://example.com/about'])
    expect(r.llmsTxt).toBe(true)
    expect(r.httpRedirectsToHttps).toBe(true)
    expect(calls.every((u) => u.startsWith('https://example.com/'))).toBe(true)
  })

  it('without a sitemap it follows links on the home page, own host only', async () => {
    const { deps, calls } = site({
      'https://example.com/': html(
        `<a href="/a">a</a><a href="https://other.org/x">x</a><a href="https://example.com/b#top">b</a>`,
      ),
      'https://example.com/a': html('a'),
      'https://example.com/b': html('b'),
    })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.sitemapUrls).toEqual([])
    expect(r.pages.map((p) => p.url)).toEqual([
      'https://example.com/',
      'https://example.com/a',
      'https://example.com/b',
    ])
    expect(calls.some((u) => u.includes('other.org'))).toBe(false)
  })

  it('reads at most 25 pages beyond the home page', async () => {
    const routes: Record<string, Fetched> = { 'https://example.com/': html(links(40)) }
    for (let i = 0; i < 40; i++) routes[`https://example.com/p${i}`] = html(`p${i}`)
    const { deps } = site(routes)
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.pages.length).toBe(26)
  })

  it('waits a second between requests', async () => {
    const { deps, calls, sleeps } = site({
      'https://example.com/': html(links(3)),
      'https://example.com/p0': html('x'),
      'https://example.com/p1': html('x'),
      'https://example.com/p2': html('x'),
    })
    await crawlSite('https://example.com', deps, OPTS)
    expect(sleeps.length).toBe(calls.length - 1)
    expect(sleeps.every((ms) => ms >= 1000)).toBe(true)
  })

  it('fails with blocked when robots.txt hides the whole site from us, and reads no page', async () => {
    const { deps, calls } = site({
      'https://example.com/robots.txt': text('User-agent: *\nDisallow: /\n'),
      'https://example.com/': html('x'),
    })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.failure?.code).toBe('blocked')
    expect(r.robots.blocksSite).toBe(true)
    expect(calls).toEqual(['https://example.com/robots.txt'])
  })

  it('skips a page robots.txt disallows but reads the rest', async () => {
    const { deps, calls } = site({
      'https://example.com/robots.txt': text('User-agent: *\nDisallow: /private\n'),
      'https://example.com/': html('<a href="/private/x">p</a><a href="/ok">ok</a>'),
      'https://example.com/ok': html('ok'),
    })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(calls.some((u) => u.includes('/private/x'))).toBe(false)
    expect(r.pages.map((p) => p.url)).toContain('https://example.com/ok')
  })

  it('does not follow a redirect to another host: records it and goes on', async () => {
    const { deps, calls } = site({
      'https://example.com/': redirect('https://other.example.org/'),
    })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.foreignRedirect).toBe('other.example.org')
    expect(r.failure).toBeNull()
    expect(calls.some((u) => u.includes('other.example.org'))).toBe(false)
    expect(r.home?.status).toBe(301)
  })

  it('refuses a redirect to a private address and makes no request to it', async () => {
    const { deps, calls } = site(
      {
        'https://example.com/': html('<a href="/go">go</a>'),
        'https://example.com/go': redirect('https://internal.example.com/'),
      },
      { 'internal.example.com': ['10.0.0.5'] },
    )
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(calls.some((u) => u.includes('internal.example.com'))).toBe(false)
    const go = r.pages.find((p) => p.url.endsWith('/go'))
    expect(go?.status).toBe(0)
    expect(go?.error).toBe('private_address')
  })

  it('follows the www twin as its own host', async () => {
    const { deps } = site({
      'https://example.com/': redirect('https://www.example.com/'),
      'https://www.example.com/': html('home'),
    })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.foreignRedirect).toBeNull()
    expect(r.home?.status).toBe(200)
    expect(r.home?.redirectChain).toEqual(['https://example.com/'])
  })

  it('marks an oversized page as truncated without failing', async () => {
    const { deps } = site({ 'https://example.com/': html('big', { truncated: true }) })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.home?.truncated).toBe(true)
    expect(r.failure).toBeNull()
  })

  it('fails with not_html when the home page answers 200 with nothing in it', async () => {
    const { deps } = site({ 'https://example.com/': reply({ body: Buffer.alloc(0) }) })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.failure?.code).toBe('not_html')
  })

  it('fails with not_html when a 200 without a content type is not markup', async () => {
    const { deps } = site({
      'https://example.com/': reply({ headers: {}, body: Buffer.from('{"ok":true}') }),
    })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.failure?.code).toBe('not_html')
  })

  it('fails with not_html when the home page is not a web page', async () => {
    const { deps } = site({
      'https://example.com/': reply({
        headers: { 'content-type': 'application/json' },
        body: Buffer.from('{"a":1}'),
      }),
    })
    const r = await crawlSite('https://example.com', deps, OPTS)
    expect(r.failure?.code).toBe('not_html')
  })

  it('fails with unreachable when the home page cannot be fetched or errors', async () => {
    const down = site({}, {})
    down.deps.transport = {
      async get() {
        throw new Error('ECONNREFUSED')
      },
    }
    expect((await crawlSite('https://example.com', down.deps, OPTS)).failure?.code).toBe('unreachable')
    const err = site({ 'https://example.com/': reply({ status: 503 }) })
    expect((await crawlSite('https://example.com', err.deps, OPTS)).failure?.code).toBe('unreachable')
  })

  it('records that plain http does not redirect to https, and not measured when the probe fails', async () => {
    const bad = site({ 'https://example.com/': html('x') }, {}, { status: 200, location: null })
    expect((await crawlSite('https://example.com', bad.deps, OPTS)).httpRedirectsToHttps).toBe(false)
    const none = site({ 'https://example.com/': html('x') })
    none.deps.httpProbe = async () => {
      throw new Error('timeout')
    }
    expect((await crawlSite('https://example.com', none.deps, OPTS)).httpRedirectsToHttps).toBeNull()
  })

  it('stops reading more pages when the deadline passes and says so', async () => {
    let t = 0
    const { deps } = site({
      'https://example.com/': html(links(5)),
      'https://example.com/p0': html('x'),
      'https://example.com/p1': html('x'),
    })
    deps.now = () => (t += 40_000)
    const r = await crawlSite('https://example.com', deps, { maxPages: 25, deadlineMs: 100_000 })
    expect(r.timedOut).toBe(true)
    expect(r.pages.length).toBeLessThan(6)
  })

  it('refuses an address it cannot check (an IP address)', async () => {
    const { deps } = site({})
    const r = await crawlSite('https://127.0.0.1/', deps, OPTS)
    expect(r.failure?.code).toBe('unreachable')
  })

  it('reads an http address as its https version', async () => {
    const { deps, calls } = site({ 'https://example.com/': html('x') })
    const r = await crawlSite('http://example.com', deps, OPTS)
    expect(r.failure).toBeNull()
    expect(calls[0]).toBe('https://example.com/robots.txt')
  })
})
