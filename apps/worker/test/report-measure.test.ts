import { describe, expect, it } from 'vitest'
import type { CrawlResult, Page } from '../src/report/crawl.ts'
import { pageMeasurementSchema } from '@mkt/shared'
import { parseRobots } from '../src/report/robots.ts'
import { fetchSpeed, measurePage, measureSite } from '../src/report/measure.ts'

const page = (url: string, body: string, over: Partial<Page> = {}): Page => ({
  url,
  status: 200,
  redirectChain: [],
  contentType: 'text/html',
  html: body,
  bytes: body.length,
  truncated: false,
  error: null,
  ...over,
})
const doc = (head: string, body = '') =>
  `<!doctype html><html lang="en-IN"><head>${head}</head><body>${body}</body></html>`

describe('measurePage', () => {
  it('reads title, description, canonical, viewport, language', () => {
    const m = measurePage(
      page(
        'https://example.com/',
        doc(
          `<title> Fresh &amp; Organic </title><meta name="description" content="Veg boxes, delivered.">
           <link rel="canonical" href="https://example.com/"><meta name="viewport" content="width=device-width">`,
        ),
      ),
    )
    expect(m.title).toBe('Fresh & Organic')
    expect(m.titleLength).toBe(15)
    expect(m.description).toBe('Veg boxes, delivered.')
    expect(m.canonical).toBe('https://example.com/')
    expect(m.viewport).toBe(true)
    expect(m.lang).toBe('en-IN')
  })

  it('reports a missing title and description as null with length 0', () => {
    const m = measurePage(page('https://example.com/', doc('')))
    expect(m).toMatchObject({
      title: null,
      titleLength: 0,
      description: null,
      descriptionLength: 0,
      viewport: false,
      canonical: null,
    })
  })

  it('counts main headings and images without an alt attribute (an empty alt is left alone)', () => {
    const m = measurePage(
      page(
        'https://example.com/',
        doc('', '<h1>A</h1><h1>B</h1><img src="a.jpg"><img src="b.jpg" alt="Box"><img src="c.jpg" alt="">'),
      ),
    )
    expect(m.h1Count).toBe(2)
    expect(m.images).toBe(3)
    expect(m.imagesMissingAlt).toBe(1)
  })

  it('reads JSON-LD types, including inside a @graph, and ignores broken JSON', () => {
    const ld = (j: string) => `<script type="application/ld+json">${j}</script>`
    const m = measurePage(
      page(
        'https://example.com/',
        doc(
          ld('{"@graph":[{"@type":"Organization"},{"@type":["LocalBusiness","Store"]}]}') + ld('{not json'),
        ),
      ),
    )
    expect(m.jsonLdTypes.sort()).toEqual(['LocalBusiness', 'Organization', 'Store'])
  })

  it('lists internal links resolved against the page, own site only, without fragments', () => {
    const m = measurePage(
      page(
        'https://example.com/shop/',
        doc(
          '',
          '<a href="/about">a</a><a href="item#top">i</a><a href="https://other.org/x">o</a><a href="mailto:a@b.c">m</a><a href="https://www.example.com/c">c</a>',
        ),
      ),
    )
    expect(m.internalLinks.sort()).toEqual(
      ['https://example.com/about', 'https://example.com/shop/item', 'https://www.example.com/c'].sort(),
    )
  })

  it('keeps a short visible text sample without scripts, styles or tags', () => {
    const m = measurePage(
      page(
        'https://example.com/',
        doc('<style>p{}</style>', '<script>var x=1</script><p>Fresh  organic</p><p>vegetables</p>'),
      ),
    )
    expect(m.textSample).toBe('Fresh organic vegetables')
  })

  it('measures an unreadable page as zeros with its status', () => {
    const m = measurePage(page('https://example.com/x', '', { status: 404 }))
    expect(m).toMatchObject({ status: 404, title: null, h1Count: 0, images: 0 })
  })
})

const crawl = (pages: Page[], over: Partial<CrawlResult> = {}): CrawlResult => ({
  home: pages[0] ?? null,
  pages,
  robots: parseRobots(null, 'MarketingSarathiSiteCheck'),
  sitemapUrls: [],
  llmsTxt: false,
  httpRedirectsToHttps: true,
  foreignRedirect: null,
  timedOut: false,
  failure: null,
  ...over,
})

describe('measureSite', () => {
  const at = '2026-12-16T10:00:00.000Z'

  it('finds duplicate titles and counts only readable pages as read', () => {
    const t = '<title>Same title here</title>'
    const m = measureSite(
      crawl([
        page('https://example.com/', doc(t)),
        page('https://example.com/a', doc(t)),
        page('https://example.com/b', doc('<title>Different one</title>')),
        page('https://example.com/c', '', { status: 404 }),
      ]),
      'example.com',
      at,
      null,
    )
    expect(m.pagesRead).toBe(3)
    expect(m.duplicateTitleUrls.sort()).toEqual(['https://example.com/', 'https://example.com/a'])
  })

  it('reports an internal link that points at a crawled page that returned 404', () => {
    const m = measureSite(
      crawl([
        page(
          'https://example.com/',
          doc('<title>Home page</title>', '<a href="/gone">g</a><a href="/ok">o</a>'),
        ),
        page('https://example.com/gone', '', { status: 404 }),
        page('https://example.com/ok', doc('<title>OK page</title>')),
      ]),
      'example.com',
      at,
      null,
    )
    expect(m.brokenLinks).toEqual([{ from: 'https://example.com/', to: 'https://example.com/gone' }])
  })

  it('carries the crawl facts: robots, sitemap, llms.txt, https, foreign redirect, speed', () => {
    const robots = parseRobots('User-agent: GPTBot\nDisallow: /\n', 'MarketingSarathiSiteCheck')
    const m = measureSite(
      crawl([page('https://example.com/', doc('<title>Home page</title>'))], {
        robots,
        sitemapUrls: ['https://example.com/', 'https://example.com/a'],
        llmsTxt: true,
        httpRedirectsToHttps: false,
        foreignRedirect: 'other.org',
      }),
      'example.com',
      at,
      72,
    )
    expect(m.robots).toEqual({ present: true, blocksSite: false, blocksAiCrawlers: ['GPTBot'] })
    expect(m.sitemap).toEqual({ present: true, urls: 2 })
    expect(m.llmsTxt).toBe(true)
    expect(m.https.redirects).toBe(false)
    expect(m.foreignRedirect).toBe('other.org')
    expect(m.speed.mobile).toBe(72)
    expect(m.measuredAt).toBe(at)
  })
})

describe('fetchSpeed', () => {
  it('is null with no key, without calling out', async () => {
    let called = false
    const f = (async () => {
      called = true
      return new Response('{}')
    }) as typeof fetch
    expect(await fetchSpeed('example.com', undefined, f)).toBeNull()
    expect(called).toBe(false)
  })

  it('is null when the call fails or the answer has no score', async () => {
    expect(
      await fetchSpeed('example.com', 'k', (async () => Promise.reject(new Error('down'))) as typeof fetch),
    ).toBeNull()
    expect(await fetchSpeed('example.com', 'k', (async () => new Response('{}')) as typeof fetch)).toBeNull()
    expect(
      await fetchSpeed('example.com', 'k', (async () => new Response('x', { status: 500 })) as typeof fetch),
    ).toBeNull()
  })

  it('returns the mobile performance score out of 100', async () => {
    const f = (async () =>
      new Response(
        JSON.stringify({ lighthouseResult: { categories: { performance: { score: 0.724 } } } }),
      )) as typeof fetch
    expect(await fetchSpeed('example.com', 'k', f)).toBe(72)
  })

  it('reads a page of unclosed tags in linear time', () => {
    const started = Date.now()
    const hostile = page('https://example.com/', `<html><body>${'<'.repeat(200_000)}`)
    const m = measurePage(hostile)
    expect(m.status).toBe(200)
    const spaced = measurePage(page('https://example.com/', `<html><body>${'<a '.repeat(100_000)}`))
    expect(spaced.internalLinks).toEqual([])
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('keeps every site-derived value inside what the result accepts', () => {
    const long = 'x'.repeat(3000)
    const m = measurePage(
      page(
        'https://example.com/',
        doc(
          `<title>${long}</title><meta name="description" content="${long}"><link rel="canonical" href="https://example.com/${long}">`,
          `<a href="/${'é'.repeat(900)}">a</a><a href="/ok">ok</a>`,
        ).replace('lang="en-IN"', `lang="${'e'.repeat(100)}"`),
      ),
    )
    expect(pageMeasurementSchema.safeParse(m).success).toBe(true)
    // The lengths stay the real ones: the rules judge those.
    expect(m.titleLength).toBe(3000)
    expect(m.internalLinks).toEqual(['https://example.com/ok'])
  })

  it('a sitemap address over the limit is cut, not carried whole', () => {
    const m = measurePage(
      page(`https://example.com/${'p'.repeat(3000)}`, '', { status: 0, error: 'refused', html: '' }),
    )
    expect(pageMeasurementSchema.safeParse(m).success).toBe(true)
  })
})
