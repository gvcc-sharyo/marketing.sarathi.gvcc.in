import { describe, expect, it } from 'vitest'
import {
  evaluateRules,
  healthScore,
  RULES,
  type PageMeasurement,
  type SiteMeasurements,
} from '../src/index.ts'

const page = (n: number, over: Partial<PageMeasurement> = {}): PageMeasurement => ({
  url: n === 0 ? 'https://example.com/' : `https://example.com/p${n}`,
  status: 200,
  redirectChain: [],
  title: `A good page title number ${n}`,
  titleLength: `A good page title number ${n}`.length,
  description: 'A helpful description of this page that is long enough to be useful to a reader.',
  descriptionLength: 78,
  h1Count: 1,
  images: 2,
  imagesMissingAlt: 0,
  canonical: n === 0 ? 'https://example.com/' : `https://example.com/p${n}`,
  viewport: true,
  jsonLdTypes: n === 0 ? ['Organization'] : [],
  internalLinks: [],
  lang: 'en',
  textSample: 'Fresh organic vegetables from our own farm, delivered to your door every week in Pune.',
  ...over,
})

const healthy = (over: Partial<SiteMeasurements> = {}): SiteMeasurements => ({
  measuredAt: '2026-12-16T10:00:00.000Z',
  host: 'example.com',
  pagesRead: 10,
  pages: Array.from({ length: 10 }, (_, i) => page(i)),
  robots: { present: true, blocksSite: false, blocksAiCrawlers: [] },
  sitemap: { present: true, urls: 30 },
  llmsTxt: true,
  https: { redirects: true },
  foreignRedirect: null,
  duplicateTitleUrls: [],
  brokenLinks: [],
  speed: { mobile: 90 },
  ...over,
})

const withPages = (fn: (p: PageMeasurement, i: number) => Partial<PageMeasurement>, count = 10) =>
  healthy({ pages: Array.from({ length: 10 }, (_, i) => page(i, i < count ? fn(page(i), i) : {})) })

const ids = (m: SiteMeasurements) => evaluateRules(m).map((f) => f.id)

describe('rules', () => {
  it('a healthy site has no findings and scores 100', () => {
    const m = healthy()
    expect(evaluateRules(m)).toEqual([])
    expect(healthScore([], m.pagesRead)).toBe(100)
  })

  it.each<[string, SiteMeasurements]>([
    ['https_missing', healthy({ https: { redirects: false } })],
    ['robots_blocks_site', healthy({ robots: { present: true, blocksSite: true, blocksAiCrawlers: [] } })],
    ['home_title_missing', withPages((_, i) => (i === 0 ? { title: null, titleLength: 0 } : {}))],
    ['foreign_redirect', healthy({ foreignRedirect: 'other.example.org' })],
    [
      'ai_crawlers_blocked',
      healthy({ robots: { present: true, blocksSite: false, blocksAiCrawlers: ['GPTBot'] } }),
    ],
    [
      'titles_missing_or_duplicate',
      healthy({ duplicateTitleUrls: ['https://example.com/p1', 'https://example.com/p2'] }),
    ],
    [
      'descriptions_missing',
      withPages((_, i) => (i === 3 ? { description: null, descriptionLength: 0 } : {})),
    ],
    ['main_heading_wrong', withPages((_, i) => (i === 2 ? { h1Count: 2 } : {}))],
    [
      'broken_internal_links',
      healthy({ brokenLinks: [{ from: 'https://example.com/', to: 'https://example.com/gone' }] }),
    ],
    ['no_structured_data', withPages(() => ({ jsonLdTypes: [] }))],
    ['no_sitemap', healthy({ sitemap: { present: false, urls: 0 } })],
    ['no_viewport', withPages((_, i) => (i === 1 ? { viewport: false } : {}))],
    ['images_without_alt', withPages((_, i) => (i === 1 ? { imagesMissingAlt: 14 } : {}))],
    ['canonical_missing', withPages((_, i) => (i === 4 ? { canonical: null } : {}))],
    ['title_length', withPages((_, i) => (i === 5 ? { title: 'Hi', titleLength: 2 } : {}))],
    [
      'description_length',
      withPages((_, i) => (i === 5 ? { description: 'Short', descriptionLength: 5 } : {})),
    ],
    ['speed_slow', healthy({ speed: { mobile: 31 } })],
  ])('%s fires on its trigger and the evidence names the pages or value', (id, m) => {
    expect(ids(m)).toContain(id)
    const f = evaluateRules(m).find((x) => x.id === id)
    expect(f?.title.length).toBeGreaterThan(5)
    expect(f?.evidence.urls.length || f?.evidence.value !== null).toBeTruthy()
  })

  it('every rule id is tested above', () => {
    expect(RULES.map((r) => r.id).sort()).toEqual(
      [
        'ai_cannot_read_pages',
        'https_missing',
        'robots_blocks_site',
        'home_title_missing',
        'foreign_redirect',
        'ai_crawlers_blocked',
        'titles_missing_or_duplicate',
        'descriptions_missing',
        'main_heading_wrong',
        'broken_internal_links',
        'no_structured_data',
        'no_sitemap',
        'no_viewport',
        'images_without_alt',
        'canonical_missing',
        'title_length',
        'description_length',
        'speed_slow',
      ].sort(),
    )
  })

  it('speed_slow is absent when speed was not measured (never a zero)', () => {
    expect(ids(healthy({ speed: { mobile: null } }))).not.toContain('speed_slow')
  })

  it('https_missing is absent when the check could not be made', () => {
    expect(ids(healthy({ https: { redirects: null } }))).not.toContain('https_missing')
  })

  it('orders findings high first, then by weight', () => {
    const m = healthy({
      https: { redirects: false },
      sitemap: { present: false, urls: 0 },
      speed: { mobile: 20 },
    })
    expect(ids(m)).toEqual(['https_missing', 'no_sitemap', 'speed_slow'])
  })

  it('no longer reports a missing llms.txt, and a stored finding with that id still scores as before (nothing)', () => {
    expect(ids(healthy({ llmsTxt: false }))).toEqual([])
    const old = {
      id: 'no_llms_txt',
      severity: 'low' as const,
      title: 'Your site has no llms.txt file for AI assistants.',
      evidence: { urls: [], value: null },
    }
    expect(healthScore([old], 10)).toBe(100)
  })

  it('the structured data finding says it helps search engines and promises nothing about AI', () => {
    const f = evaluateRules(withPages(() => ({ jsonLdTypes: [] }))).find((x) => x.id === 'no_structured_data')
    expect(f?.title).toMatch(/search engines/)
    expect(f?.title).not.toMatch(/\bAI\b|ChatGPT|cite/i)
    expect(RULES.find((r) => r.id === 'no_structured_data')?.reason).not.toMatch(/\bAI\b/)
  })

  describe('ai_cannot_read_pages', () => {
    const shell = { textSample: '' }
    it('does not fire on a normal site', () => {
      expect(ids(healthy())).not.toContain('ai_cannot_read_pages')
    })

    it('fires when the home page and most pages have almost no text, and names the home page and the page count', () => {
      const m = withPages(() => shell)
      const f = evaluateRules(m).find((x) => x.id === 'ai_cannot_read_pages')
      expect(f?.severity).toBe('high')
      expect(f?.title).toBe(
        'Your pages look empty to ChatGPT, Claude and Perplexity. They do not run JavaScript, so they cannot read pages that are drawn in the browser. Google can.',
      )
      expect(f?.evidence).toEqual({ urls: ['https://example.com/'], value: 10 })
    })

    it('is listed before the other high findings, and the true per-page findings still appear', () => {
      const m = withPages((_, i) => ({ ...shell, ...(i === 0 ? { title: null, titleLength: 0 } : {}) }))
      const order = ids({ ...m, https: { redirects: false }, sitemap: { present: false, urls: 0 } })
      expect(order.slice(0, 3)).toEqual(['ai_cannot_read_pages', 'home_title_missing', 'https_missing'])
      expect(order).toContain('no_sitemap')
    })

    it('needs the home page to be empty, and at least 80 percent of the pages', () => {
      expect(ids(withPages((_, i) => (i === 0 ? {} : shell)))).not.toContain('ai_cannot_read_pages')
      expect(ids(withPages((_, i) => (i === 0 || i > 3 ? shell : {})))).not.toContain('ai_cannot_read_pages')
      expect(ids(withPages((_, i) => (i === 0 || i > 2 ? shell : {})))).toContain('ai_cannot_read_pages')
      expect(ids(withPages((_, i) => (i === 3 ? {} : shell)))).toContain('ai_cannot_read_pages')
    })

    it('costs the weight of a high rule', () => {
      const m = withPages(() => shell)
      const f = evaluateRules(m).filter((x) => x.id === 'ai_cannot_read_pages')
      expect(healthScore(f, 10)).toBe(88)
    })
  })
})

describe('healthScore', () => {
  it('all four high site-wide rules cost 48', () => {
    const m = withPages((_, i) => (i === 0 ? { title: null, titleLength: 0 } : {}))
    const bad = {
      ...m,
      https: { redirects: false },
      robots: { present: true, blocksSite: true, blocksAiCrawlers: [] },
      foreignRedirect: 'other.example.org',
    }
    expect(healthScore(evaluateRules(bad), bad.pagesRead)).toBe(52)
  })

  it('a per-page rule on 5 of 10 pages costs half its weight', () => {
    const m = withPages((_, i) => (i < 5 ? { h1Count: 0 } : {}))
    const f = evaluateRules(m).filter((x) => x.id === 'main_heading_wrong')
    expect(healthScore(f, 10)).toBe(97)
  })

  it('never goes below 0', () => {
    const m = withPages(() => ({
      title: null,
      titleLength: 0,
      description: null,
      descriptionLength: 0,
      h1Count: 0,
      viewport: false,
      canonical: null,
      imagesMissingAlt: 2,
    }))
    const worst = {
      ...m,
      https: { redirects: false },
      robots: { present: false, blocksSite: true, blocksAiCrawlers: ['GPTBot'] },
      foreignRedirect: 'x.org',
      sitemap: { present: false, urls: 0 },
      llmsTxt: false,
      speed: { mobile: 5 },
      brokenLinks: [{ from: 'https://example.com/', to: 'https://example.com/x' }],
    }
    const s = healthScore(evaluateRules(worst), 10)
    expect(s).toBeGreaterThanOrEqual(0)
    expect(s).toBeLessThan(30)
  })
})
