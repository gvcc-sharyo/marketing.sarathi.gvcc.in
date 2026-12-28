import { fileURLToPath } from 'node:url'
import { loadAgentDefinition, REPORT_RESULT, reportJobInputSchema } from '@mkt/shared'
import type { JobHandler } from '../runner.ts'
import { crawlSite, defaultCrawlDeps } from '../report/crawl.ts'
import { runReport, type ReportDeps } from '../report/run.ts'

export const REPORT_QUESTIONS_DIR = fileURLToPath(
  new URL('../../../../agents/report_questions/', import.meta.url),
)
export const REPORT_PROBE_DIR = fileURLToPath(new URL('../../../../agents/report_probe/', import.meta.url))
export const REPORT_EXPLAIN_DIR = fileURLToPath(
  new URL('../../../../agents/report_explain/', import.meta.url),
)

const agents = {
  questions: loadAgentDefinition(REPORT_QUESTIONS_DIR),
  probe: loadAgentDefinition(REPORT_PROBE_DIR),
  explain: loadAgentDefinition(REPORT_EXPLAIN_DIR),
}

export function defaultReportDeps(): ReportDeps {
  const crawlDeps = defaultCrawlDeps()
  return {
    crawl: (siteUrl, options) => crawlSite(siteUrl, crawlDeps, options),
    fetcher: fetch,
    // The same variable the worker's config checks (config.ts); empty is unset.
    pagespeedKey: process.env['PAGESPEED_API_KEY'] || undefined,
    clock: Date.now,
    agents,
    // The same variable the worker's model client reads (main.ts): with it, Gemini requests are sent.
    geminiReady: Boolean(process.env['GEMINI_API_KEY']),
  }
}

// The job's agent is report_probe (the step that spends and reads the web); core checks all three are released
// before it starts a report.
export const siteReportHandler: JobHandler = async (ctx) => {
  const job = reportJobInputSchema.parse(ctx.input)
  return { type: REPORT_RESULT, result: await runReport(ctx, job, defaultReportDeps()) }
}
