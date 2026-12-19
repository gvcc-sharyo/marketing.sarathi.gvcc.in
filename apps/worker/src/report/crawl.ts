import http from 'node:http'
import { isPublicIPv4, ownSiteHost, photoUrlProblem } from '@mkt/shared'
import {
  FETCH_DEADLINE_MS,
  makeHttpsTransport,
  MAX_REDIRECTS,
  raceAbort,
  systemResolve,
  TIMEOUT_MS,
  type Fetched,
  type SiteDeps,
} from '../photo-import.ts'
import { tagsOf } from './html.ts'
import { parseRobots, type Robots } from './robots.ts'

// The website report's crawler. It reads only the site's own host (HTTPS, public addresses, three redirects at
// most, one request a second) with the photo importer's address checks, but unlike `fetchOwnSite` it never throws:
// a page that cannot be read comes back as a result, so the report can measure it.

export const CRAWLER_TOKEN = 'MarketingSarathiSiteCheck'
export const CRAWLER_USER_AGENT = `${CRAWLER_TOKEN}/1 (website report)`
const PAGE_BYTES = 1_000_000
const TEXT_BYTES = 500_000
const REQUEST_GAP_MS = 1000
const SKIP_EXTENSIONS =
  /\.(?:jpe?g|png|gif|webp|svg|ico|pdf|zip|mp4|mov|webm|mp3|css|js|json|xml|txt|woff2?|ttf)$/i

export interface Page {
  url: string
  status: number
  redirectChain: string[]
  contentType: string
  html: string
  bytes: number
  truncated: boolean
  // Why a page has no status: 'unreachable', 'private_address', 'foreign_redirect', 'refused'.
  error: string | null
}

export interface CrawlDeps extends SiteDeps {
  sleep(ms: number): Promise<void>
  // One plain-HTTP request to port 80 of the host: status and Location only, no body.
  httpProbe(host: string, address: string): Promise<{ status: number; location: string | null }>
  now?: () => number
}

export interface CrawlFailure {
  code: 'unreachable' | 'blocked' | 'not_html'
  message: string
}

export interface CrawlResult {
  // pages[0] is the home page when there is one.
  home: Page | null
  pages: Page[]
  robots: Robots
  sitemapUrls: string[]
  llmsTxt: boolean
  httpRedirectsToHttps: boolean | null
  foreignRedirect: string | null
  timedOut: boolean
  failure: CrawlFailure | null
}

export function defaultCrawlDeps(): CrawlDeps {
  return {
    resolve: systemResolve,
    transport: makeHttpsTransport(CRAWLER_USER_AGENT),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    httpProbe: (host, address) =>
      new Promise((resolve, reject) => {
        const request = http.request(
          {
            host: address,
            port: 80,
            method: 'GET',
            path: '/',
            headers: { host, 'user-agent': CRAWLER_USER_AGENT, 'accept-encoding': 'identity' },
            timeout: TIMEOUT_MS,
          },
          (response) => {
            const location = response.headers.location ?? null
            const status = response.statusCode ?? 0
            response.destroy()
            resolve({ status, location })
          },
        )
        request.on('timeout', () => request.destroy(new Error('timeout')))
        request.on('error', reject)
        request.end()
      }),
  }
}

const emptyRobots = (): Robots => parseRobots(null, CRAWLER_TOKEN)

class Reader {
  requests = 0
  foreignRedirect: string | null = null
  private readonly ownHost: string
  private readonly deps: CrawlDeps
  private readonly overall: AbortSignal
  constructor(ownHost: string, deps: CrawlDeps, overall: AbortSignal) {
    this.ownHost = ownHost
    this.deps = deps
    this.overall = overall
  }

  async get(rawUrl: string, maxBytes: number, accept = 'text/html,*/*;q=0.5'): Promise<Page> {
    const signal = AbortSignal.any([this.overall, AbortSignal.timeout(FETCH_DEADLINE_MS)])
    const chain: string[] = []
    let current = rawUrl
    let status = 0
    const fail = (error: string): Page => ({
      url: rawUrl,
      // A page that was never read has no status; a redirect to another host keeps the redirect's.
      status: error === 'foreign_redirect' ? status : 0,
      redirectChain: chain,
      contentType: '',
      html: '',
      bytes: 0,
      truncated: false,
      error,
    })
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let url: URL
      try {
        url = new URL(current)
      } catch {
        return fail('refused')
      }
      const name = url.hostname.toLowerCase().replace(/\.$/, '')
      const own = name === this.ownHost || name.endsWith(`.${this.ownHost}`)
      if (!own) {
        this.foreignRedirect ??= name
        return fail('foreign_redirect')
      }
      if (photoUrlProblem(current, this.ownHost) !== null) return fail('refused')
      let addresses: string[]
      try {
        addresses = await raceAbort(this.deps.resolve(name), signal)
      } catch {
        return fail('unreachable')
      }
      if (addresses.length === 0 || !addresses.every(isPublicIPv4)) return fail('private_address')
      if (this.requests > 0) await this.deps.sleep(REQUEST_GAP_MS)
      this.requests++
      let reply: Fetched
      try {
        reply = await raceAbort(
          this.deps.transport.get(url, addresses[0]!, { timeoutMs: TIMEOUT_MS, maxBytes, accept, signal }),
          signal,
        )
      } catch {
        return fail('unreachable')
      }
      status = reply.status
      if (reply.status >= 300 && reply.status < 400 && reply.headers.location) {
        chain.push(current)
        try {
          current = new URL(reply.headers.location, url).href
        } catch {
          return fail('refused')
        }
        continue
      }
      const contentType = (reply.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
      // The body is kept as text for pages and text files (robots.txt, sitemaps); other types (images, JSON) are not.
      const isText = contentType === '' || contentType.startsWith('text/') || contentType.includes('xml')
      return {
        url: current,
        status: reply.status,
        redirectChain: chain,
        contentType,
        html: isText ? reply.body.toString('utf8') : '',
        bytes: reply.body.length,
        truncated: reply.truncated,
        error: null,
      }
    }
    return fail('refused')
  }
}

// A text file (robots.txt, a sitemap, llms.txt): its text when it answered 200, else nothing.
async function getText(reader: Reader, url: string): Promise<{ status: number; text: string }> {
  const page = await reader.get(url, TEXT_BYTES, 'text/plain,application/xml,*/*;q=0.5')
  return { status: page.status, text: page.status === 200 ? page.html : '' }
}

const locs = (xml: string): string[] =>
  [...xml.matchAll(/<loc>\s*([^<\s][^<]*?)\s*<\/loc>/gi)].map((m) => m[1]!.replace(/&amp;/g, '&'))

const looksLikeHtml = (text: string): boolean =>
  /<\s*(?:!doctype|html|head|body|title|h1|p|div)\b/i.test(text.slice(0, 2000))

function linksOf(html: string, base: string): string[] {
  const out: string[] = []
  for (const tag of tagsOf(html, 'a')) {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    const target = href?.[1] ?? href?.[2]
    if (!target) continue
    try {
      const u = new URL(target, base)
      u.hash = ''
      out.push(u.href)
    } catch {
      // not a link we can use
    }
  }
  return out
}

export async function crawlSite(
  siteUrl: string,
  deps: CrawlDeps,
  options: { maxPages: number; deadlineMs: number; signal?: AbortSignal },
): Promise<CrawlResult> {
  const now = deps.now ?? Date.now
  const startedAt = now()
  const base: CrawlResult = {
    home: null,
    pages: [],
    robots: emptyRobots(),
    sitemapUrls: [],
    llmsTxt: false,
    httpRedirectsToHttps: null,
    foreignRedirect: null,
    timedOut: false,
    failure: null,
  }
  const fail = (code: CrawlFailure['code'], message: string): CrawlResult => ({
    ...base,
    failure: { code, message },
  })

  const secure = siteUrl.trim().replace(/^http:\/\//i, 'https://')
  const ownHost = ownSiteHost(secure)
  let origin: string
  try {
    origin = `https://${new URL(secure).hostname.toLowerCase()}`
  } catch {
    return fail('unreachable', 'That address is not one we can check.')
  }
  if (ownHost === null) return fail('unreachable', 'That address is not one we can check.')

  const overall = options.signal ?? new AbortController().signal
  const reader = new Reader(ownHost, deps, overall)
  const finish = (r: CrawlResult): CrawlResult => ({ ...r, foreignRedirect: reader.foreignRedirect })
  const timeUp = (): boolean => now() - startedAt > options.deadlineMs

  const robotsReply = await getText(reader, `${origin}/robots.txt`)
  const robots = parseRobots(robotsReply.status === 200 ? robotsReply.text : null, CRAWLER_TOKEN)
  base.robots = robots
  if (robots.blockedForUs) {
    return finish(
      fail(
        'blocked',
        'Your robots.txt asks crawlers, ours included, to stay away from the site, so we did not read it.',
      ),
    )
  }

  const home = await reader.get(`${origin}/`, PAGE_BYTES)
  base.home = home
  base.pages = [home]
  const foreignHome = home.error === 'foreign_redirect'
  if (!foreignHome) {
    if (home.status === 0 || home.status >= 400)
      return finish(
        fail(
          'unreachable',
          home.status === 0
            ? 'We could not reach that website.'
            : `The website answered with an error (${home.status}).`,
        ),
      )
    if (home.status === 200 && home.contentType !== '' && !home.contentType.includes('html'))
      return finish(fail('not_html', 'That address is not a web page.'))
    // A 200 with nothing in it, or with no content type and no markup, is not a page either.
    if (
      home.status === 200 &&
      (home.html.trim() === '' || (home.contentType === '' && !looksLikeHtml(home.html)))
    )
      return finish(fail('not_html', 'That address returned no web page to read.'))
  }

  // Sitemap (and the ones robots.txt lists, own host only), then llms.txt.
  const sitemapQueue = [
    `${origin}/sitemap.xml`,
    ...robots.sitemaps.filter((u) => photoUrlProblem(u, ownHost) === null),
  ]
  const seenMaps = new Set<string>()
  const found: string[] = []
  let mapsRead = 0
  while (sitemapQueue.length > 0 && mapsRead < 4 && !timeUp()) {
    const url = sitemapQueue.shift()!
    if (seenMaps.has(url)) continue
    seenMaps.add(url)
    const map = await getText(reader, url)
    mapsRead++
    if (map.status !== 200) continue
    const entries = locs(map.text)
    if (/<sitemapindex/i.test(map.text)) {
      for (const child of entries.slice(0, 3))
        if (photoUrlProblem(child, ownHost) === null) sitemapQueue.push(child)
    } else {
      found.push(...entries)
    }
  }
  const sitemapUrls = [...new Set(found)].slice(0, 500)

  const llms = await getText(reader, `${origin}/llms.txt`)
  base.llmsTxt = llms.status === 200 && llms.text.trim() !== ''

  // One plain-HTTP request to see whether it redirects to HTTPS.
  try {
    const hostname = new URL(origin).hostname
    const addresses = await deps.resolve(hostname)
    if (addresses.length > 0 && addresses.every(isPublicIPv4)) {
      const probe = await deps.httpProbe(hostname, addresses[0]!)
      if (probe.status >= 300 && probe.status < 400 && probe.location?.toLowerCase().startsWith('https://'))
        base.httpRedirectsToHttps = true
      else if (probe.status === 200) base.httpRedirectsToHttps = false
    }
  } catch {
    base.httpRedirectsToHttps = null
  }

  // The pages: from the sitemap, or from links on the home page when there is no sitemap.
  const usable = (raw: string): boolean => {
    try {
      const u = new URL(raw)
      const name = u.hostname.toLowerCase()
      return (
        u.protocol === 'https:' &&
        (name === ownHost || name.endsWith(`.${ownHost}`)) &&
        !SKIP_EXTENSIONS.test(u.pathname) &&
        robots.allows(u.pathname + u.search)
      )
    } catch {
      return false
    }
  }
  const homeKey = new URL(`${origin}/`).href
  const candidates = (
    sitemapUrls.length > 0 ? sitemapUrls : home.status === 200 ? linksOf(home.html, home.url) : []
  )
    .map((u) => {
      try {
        const x = new URL(u)
        x.hash = ''
        return x.href
      } catch {
        return ''
      }
    })
    .filter((u) => u !== '' && u !== homeKey && u !== home.url && usable(u))
  const chosen = [...new Set(candidates)].slice(0, options.maxPages)

  let timedOut = false
  for (const url of chosen) {
    if (timeUp()) {
      timedOut = true
      break
    }
    base.pages.push(await reader.get(url, PAGE_BYTES))
  }
  return finish({ ...base, sitemapUrls, timedOut })
}
