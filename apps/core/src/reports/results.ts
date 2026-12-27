import { REPORT_RESULT, reportResultSchema } from '@mkt/shared'
import { AppError } from '../errors.ts'
import type { ResultHandler, ResultHandlers } from '../jobs/results.ts'
import type { SettledHook, SettledHooks } from '../jobs/service.ts'
import { INTERNAL_MESSAGE } from './service.ts'

// The worker's report becomes the report row: ready, or failed with the plain reason. A ready row never changes.
export const reportResultHandler: ResultHandler = async (client, context) => {
  const parsed = reportResultSchema.safeParse(context.result)
  if (!parsed.success) {
    throw new AppError(422, 'invalid_result', 'The report result does not have the expected shape.')
  }
  const r = parsed.data
  const state = r.failure ? 'failed' : 'ready'
  const updated = await client.query(
    `update app.site_report
        set state = $3, measurements = $4::jsonb, findings = $5::jsonb, questions = $6::jsonb, probes = $7::jsonb,
            summary = $8::jsonb, score = $9, partial = $10, partial_reasons = $11, failure = $12::jsonb,
            engines = $13::jsonb, progress = '{}'::jsonb, finished_at = now()
      where brand_id = $1 and run_id = $2 and state in ('queued', 'running')`,
    [
      context.brandId,
      context.runId,
      state,
      JSON.stringify(r.measurements),
      JSON.stringify(r.findings),
      JSON.stringify(r.questions),
      JSON.stringify(r.probes),
      JSON.stringify(r.summary),
      r.score,
      r.partial,
      r.partialReasons,
      JSON.stringify(r.failure),
      JSON.stringify(r.engines),
    ],
  )
  return { applied: (updated.rowCount ?? 0) > 0, state }
}

// A job that died or was cancelled before it posted: the report says so, in plain words.
export const reportSettledHook: SettledHook = async (client, context) => {
  await client.query(
    `update app.site_report
        set state = 'failed', progress = '{}'::jsonb, finished_at = now(),
            failure = $3::jsonb
      where brand_id = $1 and run_id = $2 and state in ('queued', 'running')`,
    [
      context.brandId,
      context.runId,
      JSON.stringify({ stage: 'read', code: 'internal', message: INTERNAL_MESSAGE }),
    ],
  )
}

export function registerReportHandlers(results: ResultHandlers, settled: SettledHooks): void {
  results.set(REPORT_RESULT, reportResultHandler)
  settled.set(REPORT_RESULT, reportSettledHook)
}
