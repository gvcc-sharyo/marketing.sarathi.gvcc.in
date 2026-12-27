import type { Finding, PageMeasurement, SiteMeasurements } from './schema.ts'

export interface Rule {
  id: string
  severity: Finding['severity']
  // High 12, medium 6, low 2: the cost to the score when the rule fires over the whole site. Why: a high rule can
  // stop the site being found or trusted at all; a medium one hurts a share of visitors or AI readers; a low one
  // is a polish item.
  weight: number
  // 'site' costs the full weight; 'page' costs weight x (affected pages / pages read).
  scope: 'site' | 'page'
  reason: string
  check(m: SiteMeasurements): Finding | null
}

// A page with less visible text than this, read without running JavaScript, looks empty to an AI crawler.
export const MIN_READABLE_TEXT = 60
const EMPTY_SHARE = 0.8

const W = { high: 12, medium: 6, low: 2 } as const

// The phone-speed limits. The score bands are Lighthouse's; the other three are Google's "poor" lines for Largest
// Contentful Paint (4 s) and Cumulative Layout Shift (0.25), and a Total Blocking Time of 600 ms, Lighthouse's
// poor line on a phone.
export const SPEED = {
  slowBelow: 50,
  fastFrom: 90,
  lcpSlowMs: 4000,
  clsJumpsAbove: 0.25,
  clsSettledBelow: 0.1,
  tbtHeavyMs: 600,
} as const
// Milliseconds as seconds to one decimal (4,260 ms is 4.3).
const tenths = (ms: number): number => Math.round(ms / 100) / 10
const ok = (m: SiteMeasurements): PageMeasurement[] => m.pages.filter((p) => p.status === 200)
const finding = (
  rule: Pick<Rule, 'id' | 'severity'>,
  title: string,
  urls: string[],
  value: string | number | null = null,
): Finding => ({ id: rule.id, severity: rule.severity, title, evidence: { urls: urls.slice(0, 50), value } })
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

function define(
  id: string,
  severity: Rule['severity'],
  scope: Rule['scope'],
  reason: string,
  run: (
    m: SiteMeasurements,
    f: (title: string, urls?: string[], value?: string | number | null) => Finding,
  ) => Finding | null,
): Rule {
  return {
    id,
    severity,
    weight: W[severity],
    scope,
    reason,
    check: (m) => run(m, (title, urls = [], value = null) => finding({ id, severity }, title, urls, value)),
  }
}

const pageRule = (
  id: string,
  severity: Rule['severity'],
  reason: string,
  affected: (m: SiteMeasurements) => string[],
  title: (n: number) => string,
  value?: (m: SiteMeasurements) => number,
): Rule =>
  define(id, severity, 'page', reason, (m, f) => {
    const urls = affected(m)
    return urls.length === 0 ? null : f(title(urls.length), urls, value ? value(m) : urls.length)
  })

export const RULES: ReadonlyArray<Rule> = [
  // High rules of equal weight sort by id, so this one, which leads the list when it fires, comes first.
  define(
    'ai_cannot_read_pages',
    'high',
    'site',
    'ChatGPT, Claude and Perplexity read the page as it is sent, without running JavaScript, so a page drawn in the browser is empty to them.',
    (m, f) => {
      const read = ok(m)
      const home = m.pages[0]
      if (!home || home.status !== 200 || home.textSample.trim().length >= MIN_READABLE_TEXT) return null
      const empty = read.filter((p) => p.textSample.trim().length < MIN_READABLE_TEXT)
      if (empty.length < Math.ceil(read.length * EMPTY_SHARE)) return null
      return f(
        'Your pages look empty to ChatGPT, Claude and Perplexity. They do not run JavaScript, so they cannot read pages that are drawn in the browser. Google can.',
        [home.url],
        read.length,
      )
    },
  ),
  define(
    'https_missing',
    'high',
    'site',
    'Visitors and browsers distrust a site that stays on plain http.',
    (m, f) =>
      m.https.redirects === false
        ? f('Your site does not send visitors to the secure (https) version.', [], 'no redirect')
        : null,
  ),
  define(
    'robots_blocks_site',
    'high',
    'site',
    'If robots.txt hides the whole site, search engines cannot read it.',
    (m, f) =>
      m.robots.blocksSite
        ? f('Your robots.txt tells search engines to stay away from the whole site.', [
            `https://${m.host}/robots.txt`,
          ])
        : null,
  ),
  define(
    'home_title_missing',
    'high',
    'site',
    'The home page title is the first thing a search result shows.',
    (m, f) => {
      const home = m.pages[0]
      return home && home.status === 200 && !home.title?.trim()
        ? f('Your home page has no title.', [home.url])
        : null
    },
  ),
  define(
    'foreign_redirect',
    'high',
    'site',
    'A site that sends everyone to another address cannot be measured as itself.',
    (m, f) =>
      m.foreignRedirect
        ? f(`Your site sends visitors to ${m.foreignRedirect}.`, [], m.foreignRedirect)
        : null,
  ),
  define(
    'ai_crawlers_blocked',
    'medium',
    'site',
    'AI assistants cannot read pages that robots.txt blocks for them.',
    (m, f) =>
      m.robots.blocksAiCrawlers.length > 0
        ? f(
            `Your robots.txt blocks AI crawlers: ${m.robots.blocksAiCrawlers.join(', ')}.`,
            [],
            m.robots.blocksAiCrawlers.length,
          )
        : null,
  ),
  pageRule(
    'titles_missing_or_duplicate',
    'medium',
    'Each page needs its own title to be told apart in search results.',
    // The home page's own missing title is the high rule home_title_missing; it is not counted twice.
    (m) => [
      ...new Set([
        ...ok(m)
          .filter((p, i) => i > 0 && !p.title?.trim())
          .map((p) => p.url),
        ...m.duplicateTitleUrls,
      ]),
    ],
    (n) => `${plural(n, 'page has', 'pages have')} a missing or repeated title.`,
  ),
  pageRule(
    'descriptions_missing',
    'medium',
    'A description is the text a search result shows under the title.',
    (m) =>
      ok(m)
        .filter((p) => !p.description?.trim())
        .map((p) => p.url),
    (n) => `${plural(n, 'page has', 'pages have')} no description.`,
  ),
  pageRule(
    'main_heading_wrong',
    'medium',
    'One main heading per page tells readers and search engines what the page is about.',
    (m) =>
      ok(m)
        .filter((p) => p.h1Count !== 1)
        .map((p) => p.url),
    (n) => `${plural(n, 'page does', 'pages do')} not have exactly one main heading.`,
  ),
  pageRule(
    'broken_internal_links',
    'medium',
    'A link that leads to a missing page loses the visitor.',
    (m) => [...new Set(m.brokenLinks.map((l) => l.from))],
    (n) => `${plural(n, 'page links', 'pages link')} to a page that does not exist.`,
    (m) => m.brokenLinks.length,
  ),
  define(
    'no_structured_data',
    'medium',
    'site',
    'Structured data helps search engines show the business correctly in results.',
    (m, f) =>
      ok(m).every((p) => p.jsonLdTypes.length === 0)
        ? f(
            'None of the pages we read describes the business in a way search engines can read (structured data). It helps them show your business correctly.',
            m.pages.slice(0, 1).map((p) => p.url),
            0,
          )
        : null,
  ),
  define('no_sitemap', 'medium', 'site', 'A sitemap lists the pages a search engine should find.', (m, f) =>
    !m.sitemap.present ? f('Your site has no sitemap.', [`https://${m.host}/sitemap.xml`]) : null,
  ),
  pageRule(
    'no_viewport',
    'medium',
    'Without a viewport tag a page does not fit a phone screen.',
    (m) =>
      ok(m)
        .filter((p) => !p.viewport)
        .map((p) => p.url),
    (n) => `${plural(n, 'page is', 'pages are')} not set up for phone screens.`,
  ),
  pageRule(
    'images_without_alt',
    'low',
    'A short description on each image helps blind visitors and search engines.',
    (m) =>
      ok(m)
        .filter((p) => p.imagesMissingAlt > 0)
        .map((p) => p.url),
    (n) => `${plural(n, 'page has', 'pages have')} images with no description.`,
    (m) => ok(m).reduce((sum, p) => sum + p.imagesMissingAlt, 0),
  ),
  pageRule(
    'canonical_missing',
    'low',
    'A canonical link says which address is the real one when a page has several.',
    (m) =>
      ok(m)
        .filter((p) => !p.canonical)
        .map((p) => p.url),
    (n) => `${plural(n, 'page has', 'pages have')} no canonical link.`,
  ),
  pageRule(
    'title_length',
    'low',
    'A title that is too short says little; one that is too long is cut off.',
    (m) =>
      ok(m)
        .filter((p) => p.title && (p.titleLength < 15 || p.titleLength > 65))
        .map((p) => p.url),
    (n) => `${plural(n, 'page has', 'pages have')} a title that is too short or too long.`,
  ),
  pageRule(
    'description_length',
    'low',
    'A description that is too short or too long is less useful in a result.',
    (m) =>
      ok(m)
        .filter((p) => p.description && (p.descriptionLength < 50 || p.descriptionLength > 170))
        .map((p) => p.url),
    (n) => `${plural(n, 'page has', 'pages have')} a description that is too short or too long.`,
  ),
  // The llms.txt check was removed: no major AI service has confirmed it reads that file. Stored reports that carry
  // the finding stay readable; it is no longer scored (healthScore skips an id with no rule) or compared.
  // Phone speed, from Google PageSpeed (Lighthouse's own bands: under 50 poor, 50 to 89 needs improvement). Only a
  // measured number fires a rule: "not measured" is never a finding. The score rules exclude each other; the three
  // causes below are low because the score rule already carries the cost of a slow page.
  define(
    'speed_slow',
    'high',
    'site',
    'Most people shop on their phone, and many leave a page that is slow to open before they see what you sell.',
    (m, f) =>
      m.speed.mobile !== null && m.speed.mobile < SPEED.slowBelow
        ? f(`Your home page scores ${m.speed.mobile} out of 100 for speed on a phone.`, [], m.speed.mobile)
        : null,
  ),
  define(
    'speed_needs_work',
    'medium',
    'site',
    'A page that is a little slow on a phone loses some of the people who would have stayed on a faster one.',
    (m, f) =>
      m.speed.mobile !== null && m.speed.mobile >= SPEED.slowBelow && m.speed.mobile < SPEED.fastFrom
        ? f(`Your home page scores ${m.speed.mobile} out of 100 for speed on a phone.`, [], m.speed.mobile)
        : null,
  ),
  define(
    'speed_main_part_slow',
    'low',
    'site',
    'Visitors wait for the biggest picture or block of text a page opens with before they see anything useful.',
    (m, f) => {
      const ms = m.speed.lcpMs ?? null
      if (ms === null || ms <= SPEED.lcpSlowMs) return null
      const seconds = tenths(ms)
      return f(`The main part of your home page takes ${seconds} seconds to appear on a phone.`, [], seconds)
    },
  ),
  define(
    'speed_page_jumps',
    'low',
    'site',
    'When the page moves about while it loads, people lose their place or tap the wrong thing.',
    (m, f) => {
      const cls = m.speed.cls ?? null
      return cls !== null && cls > SPEED.clsJumpsAbove
        ? f('Parts of your home page jump about while it loads on a phone.', [], cls)
        : null
    },
  ),
  define(
    'speed_heavy_scripts',
    'low',
    'site',
    'While scripts keep the page busy, it does not answer a tap, so it feels stuck.',
    (m, f) => {
      const ms = m.speed.tbtMs ?? null
      if (ms === null || ms <= SPEED.tbtHeavyMs) return null
      const seconds = tenths(ms)
      return f(
        `Scripts keep your home page busy for ${seconds} seconds before it answers a tap on a phone.`,
        [],
        seconds,
      )
    },
  ),
]

const ORDER = { high: 0, medium: 1, low: 2 } as const

export function evaluateRules(m: SiteMeasurements): Finding[] {
  const weight = new Map(RULES.map((r) => [r.id, r.weight]))
  return RULES.map((r) => r.check(m))
    .filter((f): f is Finding => f !== null)
    .sort(
      (a, b) =>
        ORDER[a.severity] - ORDER[b.severity] ||
        (weight.get(b.id) ?? 0) - (weight.get(a.id) ?? 0) ||
        a.id.localeCompare(b.id),
    )
}

// 100 minus what each finding costs: the rule's weight, in full for a site-wide rule and in proportion to the
// pages affected for a page rule. A snapshot measure, not a promise about rankings.
export function healthScore(findings: Finding[], pagesRead: number): number {
  const byId = new Map(RULES.map((r) => [r.id, r]))
  let cost = 0
  for (const f of findings) {
    const rule = byId.get(f.id)
    if (!rule) continue
    const share =
      rule.scope === 'site' ? 1 : pagesRead > 0 ? Math.min(1, f.evidence.urls.length / pagesRead) : 1
    cost += rule.weight * share
  }
  return Math.max(0, Math.min(100, Math.round(100 - cost)))
}
