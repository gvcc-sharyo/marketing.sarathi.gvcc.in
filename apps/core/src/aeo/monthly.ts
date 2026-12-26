import type { Pool } from '@mkt/db'
import { isMonthlyCheckDayIst, monthStartIst } from '../content/plan-due.ts'
import { AppError } from '../errors.ts'
import { startAeoBatch, type AeoDeps } from './service.ts'

// The monthly answers tick: once a month, in the first week in India, for every customer business that has the AEO
// service set up or working (app.brands_with_aeo), the answers agent writes the month's set, once this month's website
// report has finished. A business that is not ready is skipped with a plain code, to be tried on the next tick; one
// business's refusal or failure never stops the others. Plain code: it decides nothing a person should decide.

export interface MonthlyAnswersResult {
  started: number
  alreadyDone: number
  skipped: { brandId: string; code: string }[]
}

export async function aeoBatchesDue(pool: Pool, deps: AeoDeps): Promise<MonthlyAnswersResult> {
  const result: MonthlyAnswersResult = { started: 0, alreadyDone: 0, skipped: [] }
  const now = deps.now()
  if (!isMonthlyCheckDayIst(now)) return result
  const monthStart = monthStartIst(now)
  const brands = await pool.query<{ id: string }>('select app.brands_with_aeo() as id')
  for (const { id: brandId } of brands.rows) {
    try {
      const started = await startAeoBatch(pool, deps, brandId, monthStart)
      if (started.done) result.alreadyDone += 1
      else result.started += 1
    } catch (error) {
      result.skipped.push({ brandId, code: error instanceof AppError ? error.code : 'failed' })
    }
  }
  return result
}
