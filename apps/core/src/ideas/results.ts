import { TREND_RESULT, parseTrendResult } from '@mkt/shared'
import { AppError } from '../errors.ts'
import type { ResultHandler, ResultHandlers } from '../jobs/results.ts'
import type { SettledHook, SettledHooks } from '../jobs/service.ts'
import { INTERNAL_MESSAGE } from './service.ts'

// The worker's result becomes the ask's answer: ready, and never changed afterwards.
export const ideaResultHandler: ResultHandler = async (client, context) => {
  const parsed = parseTrendResult(context.result)
  if (!parsed) throw new AppError(422, 'invalid_result', 'The idea result does not have the expected shape.')
  const updated = await client.query(
    `update app.idea
        set state = 'ready', result = $3::jsonb, failure = null, finished_at = now()
      where brand_id = $1 and run_id = $2 and state = 'working'`,
    [context.brandId, context.runId, JSON.stringify(parsed)],
  )
  return { applied: (updated.rowCount ?? 0) > 0 }
}

// A job that died or was cancelled before it posted: the ask says so, in plain words.
export const ideaSettledHook: SettledHook = async (client, context) => {
  await client.query(
    `update app.idea
        set state = 'failed', failure = $3, finished_at = now()
      where brand_id = $1 and run_id = $2 and state = 'working'`,
    [context.brandId, context.runId, INTERNAL_MESSAGE],
  )
}

export function registerIdeaHandlers(results: ResultHandlers, settled: SettledHooks): void {
  results.set(TREND_RESULT, ideaResultHandler)
  settled.set(TREND_RESULT, ideaSettledHook)
}
