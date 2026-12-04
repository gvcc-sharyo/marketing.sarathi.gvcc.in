import type { Pool } from '@mkt/db'
import { AppError } from '../errors.ts'
import { planWeekFor, type ContentDeps } from './plan.ts'

// The weekly tick (spec 5.3): for every brand that switched "plan every week by itself" on, plan the coming week
// when it is Thursday to Sunday in India, so the next week is ready before it starts. Plain code: it never decides
// anything a person should decide, and one brand's refusal or failure never stops the others.

const IST_OFFSET_MS = 5.5 * 3_600_000
const DAY_MS = 86_400_000

// The date and weekday (0 Sunday to 6 Saturday) in India at this moment.
function istDay(now: Date): { date: Date; weekday: number } {
  const date = new Date(Math.floor((now.getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS)
  return { date, weekday: date.getUTCDay() }
}

// The next Monday strictly after today in India time, as YYYY-MM-DD.
export function comingMondayIst(now: Date): string {
  const { date, weekday } = istDay(now)
  const ahead = (8 - weekday) % 7 || 7
  return new Date(date.getTime() + ahead * DAY_MS).toISOString().slice(0, 10)
}

// Thursday, Friday, Saturday or Sunday in India.
export const isPlanningDayIst = (now: Date): boolean => {
  const { weekday } = istDay(now)
  return weekday === 0 || weekday >= 4
}

export interface PlanDueResult {
  planned: number
  alreadyPlanned: number
  skipped: { brandId: string; code: string }[]
}

export async function planDue(pool: Pool, deps: ContentDeps): Promise<PlanDueResult> {
  const result: PlanDueResult = { planned: 0, alreadyPlanned: 0, skipped: [] }
  const now = deps.now()
  if (!isPlanningDayIst(now)) return result
  const weekStart = comingMondayIst(now)
  const brands = await pool.query<{ id: string }>('select app.brands_with_auto_plan() as id')
  for (const { id: brandId } of brands.rows) {
    try {
      const done = await planWeekFor(pool, deps, { brandId, weekStart, actor: { kind: 'system' } })
      if (done.alreadyPlanned) result.alreadyPlanned += 1
      else result.planned += 1
    } catch (error) {
      result.skipped.push({ brandId, code: error instanceof AppError ? error.code : 'failed' })
    }
  }
  return result
}
