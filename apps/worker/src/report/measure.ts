import type { PageMeasurement, SiteMeasurements } from '@mkt/shared'
import type { CrawlResult, Page } from './crawl.ts'
import { stripTags, tagsOf } from './html.ts'

// Measuring reads a page's text by scanning for tags, not with a pattern that can backtrack on a hostile page
// (as the photo importer does), and does not add an HTML parser.

const TEXT_SAMPLE = 4000
const TAG_MAX = 3000
const LINKS_MAX = 300
// What the stored result accepts: a long value from a site is cut here, never sent whole (the lengths the rules
// judge are counted before the cut).
const URL_MAX = 2000
const cut = (s: string, max: number): string => (s.length > max ? s.slice(0, max) : s)

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1]?.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()

function attrsOf(tag: string): Map<string, string> {
  const found = new Map<string, string>()
  if (tag.length > TAG_MAX) return found
  for (const m of tag.matchAll(/([a-zA-Z:_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g))
    found.set(m[1]!.toLowerCase(), decode(m[2] ?? m[3] ?? m[4] ?? ''))
  return found
}

// The text between <name ...> and </name>, found by scanning for both markers.
function blocksOf(html: string, name: string, limit = 50): { open: string; inner: string }[] {
  const lower = html.toLowerCase()
  const out: { open: string; inner: string }[] = []
  let at = 0
  for (let n = 0; n < limit; n++) {
    const start = lower.indexOf(`<${name}`, at)
    if (start === -1) break
    const openEnd = lower.indexOf('>', start)
    if (openEnd === -1) break
    const close = lower.indexOf(`</${name}`, openEnd)
    const end = close === -1 ? lower.length : close
    out.push({ open: html.slice(start, openEnd + 1), inner: html.slice(openEnd + 1, end) })
    at = close === -1 ? lower.length : close + name.length + 3
  }
  return out
}

function visibleText(html: string): string {
  let text = html
  for (const name of ['script', 'style', 'noscript']) {
    const lower = text.toLowerCase()
    let at = 0
    let out = ''
    for (;;) {
      const start = lower.indexOf(`<${name}`, at)
      if (start === -1) break
      out += text.slice(at, start)
      const close = lower.indexOf(`</${name}`, start)
      if (close === -1) {
        at = text.length
        break
      }
      const closeEnd = lower.indexOf('>', close)
      at = closeEnd === -1 ? text.length : closeEnd + 1
    }
    text = out + text.slice(at)
  }
  return squash(decode(stripTags(text))).slice(0, TEXT_SAMPLE)
}

function typesOf(node: unknown, depth = 0): string[] {
  if (depth > 6 || node === null || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap((n) => typesOf(n, depth + 1))
  const o = node as Record<string, unknown>
  const own = ([] as unknown[]).concat(o['@type'] ?? []).filter((t): t is string => typeof t === 'string')
  return [...own, ...typesOf(o['@graph'], depth + 1)]
}

const siteKey = (host: string): string => host.toLowerCase().replace(/^www\./, '')

export function measurePage(page: Page): PageMeasurement {
  const empty: PageMeasurement = {
    url: cut(page.url, URL_MAX),
    status: page.status,
    redirectChain: page.redirectChain.slice(0, 5).map((u) => cut(u, URL_MAX)),
    title: null,
    titleLength: 0,
    description: null,
    descriptionLength: 0,
    h1Count: 0,
    images: 0,
    imagesMissingAlt: 0,
    canonical: null,
    viewport: false,
    jsonLdTypes: [],
    internalLinks: [],
    lang: null,
    textSample: '',
  }
  if (page.status !== 200 || page.html === '') return empty
  const html = page.html
  const titleBlock = blocksOf(html, 'title', 1)[0]
  const title = titleBlock ? squash(decode(titleBlock.inner)) : ''
  let description = ''
  let viewport = false
  for (const tag of tagsOf(html, 'meta')) {
    const a = attrsOf(tag)
    const key = (a.get('name') ?? '').toLowerCase()
    if (key === 'description' && description === '') description = squash(a.get('content') ?? '')
    if (key === 'viewport') viewport = true
  }
  let canonical: string | null = null
  for (const tag of tagsOf(html, 'link')) {
    const a = attrsOf(tag)
    if ((a.get('rel') ?? '').toLowerCase().split(/\s+/).includes('canonical') && a.get('href'))
      canonical = a.get('href')!
  }
  const imgs = tagsOf(html, 'img')
  const jsonLd: string[] = []
  for (const block of blocksOf(html, 'script', 200)) {
    if ((attrsOf(block.open).get('type') ?? '').toLowerCase() !== 'application/ld+json') continue
    try {
      jsonLd.push(...typesOf(JSON.parse(block.inner)))
    } catch {
      // Not JSON: it names no type.
    }
  }
  let base: URL | null
  try {
    base = new URL(page.url)
  } catch {
    base = null
  }
  const links = new Set<string>()
  if (base) {
    for (const tag of tagsOf(html, 'a')) {
      const href = attrsOf(tag).get('href')
      if (!href) continue
      try {
        const u = new URL(href, base)
        if (u.protocol !== 'https:' && u.protocol !== 'http:') continue
        if (siteKey(u.hostname) !== siteKey(base.hostname)) continue
        u.hash = ''
        // An address the result cannot hold (long, or widened by percent-encoding) is not listed.
        if (u.href.length > URL_MAX) continue
        links.add(u.href)
        if (links.size >= LINKS_MAX) break
      } catch {
        // Not a link we can use.
      }
    }
  }
  const htmlTag = tagsOf(html, 'html')[0]
  return {
    ...empty,
    title: title ? cut(title, 1000) : null,
    titleLength: title.length,
    description: description ? cut(description, URL_MAX) : null,
    descriptionLength: description.length,
    h1Count: tagsOf(html, 'h1').length,
    images: imgs.length,
    imagesMissingAlt: imgs.filter((tag) => !attrsOf(tag).has('alt')).length,
    canonical: canonical === null ? null : cut(canonical, URL_MAX),
    viewport,
    jsonLdTypes: [...new Set(jsonLd)].slice(0, 30).map((t) => cut(t, 80)),
    internalLinks: [...links],
    lang: htmlTag ? cut(attrsOf(htmlTag).get('lang') ?? '', 40) || null : null,
    textSample: visibleText(html),
  }
}

export function measureSite(
  crawl: CrawlResult,
  host: string,
  measuredAt: string,
  speedMobile: number | null,
): SiteMeasurements {
  const pages = crawl.pages.map(measurePage)
  const readable = pages.filter((p) => p.status === 200)
  const byTitle = new Map<string, string[]>()
  for (const p of readable) {
    const key = p.title?.toLowerCase().trim()
    if (key) byTitle.set(key, [...(byTitle.get(key) ?? []), p.url])
  }
  const duplicateTitleUrls = [...byTitle.values()].filter((urls) => urls.length > 1).flat()
  const gone = new Set(pages.filter((p) => p.status === 404 || p.status === 410).map((p) => p.url))
  const brokenLinks: { from: string; to: string }[] = []
  for (const p of readable)
    for (const to of p.internalLinks) if (gone.has(to)) brokenLinks.push({ from: p.url, to })
  return {
    measuredAt,
    host,
    pagesRead: readable.length,
    pages,
    robots: {
      present: crawl.robots.present,
      blocksSite: crawl.robots.blocksSite,
      blocksAiCrawlers: crawl.robots.blocksAiCrawlers,
    },
    sitemap: { present: crawl.sitemapUrls.length > 0, urls: crawl.sitemapUrls.length },
    llmsTxt: crawl.llmsTxt,
    https: { redirects: crawl.httpRedirectsToHttps },
    foreignRedirect: crawl.foreignRedirect,
    duplicateTitleUrls,
    brokenLinks: brokenLinks.slice(0, 200),
    speed: { mobile: speedMobile },
  }
}

// Google's free PageSpeed result for the home page on a phone, out of 100. No key, or any failure, is "not measured".
export async function fetchSpeed(
  host: string,
  apiKey: string | undefined,
  fetcher: typeof fetch,
): Promise<number | null> {
  if (!apiKey) return null
  try {
    const query = new URLSearchParams({
      url: `https://${host}/`,
      strategy: 'mobile',
      category: 'performance',
      key: apiKey,
    })
    const response = await fetcher(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${query}`, {
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) return null
    const body = (await response.json()) as {
      lighthouseResult?: { categories?: { performance?: { score?: unknown } } }
    }
    const score = body.lighthouseResult?.categories?.performance?.score
    return typeof score === 'number' && score >= 0 && score <= 1 ? Math.round(score * 100) : null
  } catch {
    return null
  }
}
