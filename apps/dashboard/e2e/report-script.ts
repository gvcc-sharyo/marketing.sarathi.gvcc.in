// What the stand-in model and the crawler answer when the browser checks run a website report. Every reply is
// fixed, so a run is the same each time, and valid against the report agents' schemas (the core checks them).
//
// The site is AutoShield: two pages, no sitemap, no llms.txt. The model names AutoShield in every third answer
// (three of ten) and the pages it cites are AutoShield's own in those.
import { agentFilesHash, REPORT_RESULT, reportJobInputSchema } from '@mkt/shared'
import { defaultReportDeps, REPORT_PROBE_DIR } from '../../worker/src/agents/report.ts'
import type { ModelClient } from '../../worker/src/model.ts'
import type { CrawlResult, Page } from '../../worker/src/report/crawl.ts'
import { parseRobots } from '../../worker/src/report/robots.ts'
import { runReport } from '../../worker/src/report/run.ts'
import type { HandlerEntry } from '../../worker/src/runner.ts'

export const REPORT_QUESTIONS = Array.from(
  { length: 10 },
  (_, i) => `Which paint protection film is best for a car, number ${i + 1}?`,
)

const page = (url: string, title: string, text: string): Page => ({
  url,
  status: 200,
  redirectChain: [],
  contentType: 'text/html',
  html: `<html lang="en"><head><title>${title}</title><meta name="viewport" content="x"></head><body><h1>${title}</h1><p>${text}</p></body></html>`,
  bytes: 200,
  truncated: false,
  error: null,
})
const PAGES = [
  page('https://autoshield.example/', 'AutoShield Pune home', 'We install paint protection film on cars.'),
  page('https://autoshield.example/ppf', 'Paint protection film', 'Full body and partial film.'),
]
export const FIXTURE_SITE: CrawlResult = {
  home: PAGES[0]!,
  pages: PAGES,
  robots: parseRobots(null, 'x'),
  sitemapUrls: [],
  llmsTxt: false,
  httpRedirectsToHttps: true,
  foreignRedirect: null,
  timedOut: false,
  failure: null,
}

const usage = { inputTokens: 1000, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0 }

// The question writer, the probe and the explainer are told apart by what their request carries.
export function withReportAnswers(inner: ModelClient): ModelClient {
  let n = 0
  return {
    async send(request) {
      const first = String(request.messages[0]?.content)
      const reply = (text: string, extra: object = {}) => ({
        text,
        messageId: `msg_report_${(n += 1)}`,
        requestId: null,
        stopReason: 'end_turn',
        usage: { ...usage, ...extra },
      })
      if (first.includes('<measurements')) {
        const ids = [...new Set([...first.matchAll(/"id":\s*"([a-z_]+)"/g)].map((m) => m[1]!))]
        return reply(
          JSON.stringify({
            summary: 'We read the site and looked at how AI answers treat it.',
            findings: ids.map((id) => ({
              id,
              meaning: 'It affects how easily the site is found.',
              action: 'Fix it.',
            })),
          }),
        )
      }
      if (request.tools?.length && first.includes('<question')) {
        // Named in the questions numbered 3, 6 and 9 (three of ten), whatever else ran before in this stack.
        const number = Number(/number (\d+)\?/.exec(first)?.[1] ?? 0)
        const named = number > 0 && number % 3 === 0
        const text = named ? 'AutoShield is a popular choice in Pune.' : 'Many shops do this.'
        const url = named ? 'https://autoshield.example/ppf' : 'https://other.example/a'
        return {
          ...reply(text, { serverToolSearches: 1, serverToolFetches: 0 }),
          content: [{ type: 'text', text, citations: [{ type: 'web_search_result_location', url }] }],
        }
      }
      if (/Paint protection|AutoShield/.test(first) && !request.tools?.length && first.includes('<page')) {
        return reply(JSON.stringify({ questions: REPORT_QUESTIONS }))
      }
      return inner.send(request)
    },
  }
}

// The production report handler with the crawl replaced by the fixture site: the crawler reads only public HTTPS.
export function reportHandlers(): Record<string, HandlerEntry> {
  return {
    'site_report.v1': {
      agent: 'report_probe',
      filesHash: agentFilesHash(REPORT_PROBE_DIR),
      handler: async (ctx) => {
        const job = reportJobInputSchema.parse(ctx.input)
        return {
          type: REPORT_RESULT,
          result: await runReport(ctx, job, {
            ...defaultReportDeps(),
            crawl: async () => FIXTURE_SITE,
            fetcher: (async () => new Response('{}')) as typeof fetch,
            pagespeedKey: undefined,
          }),
        }
      },
    },
  }
}
