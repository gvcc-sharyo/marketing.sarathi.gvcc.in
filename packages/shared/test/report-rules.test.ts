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
  textSample: 'Fresh organic vegetables.',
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
    ['no_llms_txt', healthy({ llmsTxt: false })],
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
        'no_llms_txt',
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
      llmsTxt: false,
      https: { redirects: false },
      sitemap: { present: false, urls: 0 },
    })
    expect(ids(m)).toEqual(['https_missing', 'no_sitemap', 'no_llms_txt'])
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
