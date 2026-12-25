import { withBrand, type Pool } from '@mkt/db'
import { isPlanningDayIst } from '../content/plan-due.ts'
import { AppError } from '../errors.ts'
import { askForIdeas, type IdeaDeps } from './service.ts'

// The weekly ideas tick: for every business that switched "plan every week by itself" on, the trend agent writes one
// set of ideas a week, so there is something to read before the week is planned. It runs with the weekly plan, from
// Thursday to Sunday in India, is not counted against the customer's monthly allowance, and one business's refusal or
// failure never stops the others. Plain code: it decides nothing a person should decide.
export const WEEKLY_BRIEF = 'What is current in our field this week, and which of it could we post about?'
// A little under a week, so a Thursday ask is followed by the next Thursday's.
const SPACING_DAYS = 6

export interface WeeklyIdeasResult {
  asked: number
  alreadyAsked: number
  skipped: { brandId: string; code: string }[]
}

export async function weeklyIdeasDue(pool: Pool, deps: IdeaDeps): Promise<WeeklyIdeasResult> {
  const result: WeeklyIdeasResult = { asked: 0, alreadyAsked: 0, skipped: [] }
  const now = deps.now()
  if (!isPlanningDayIst(now)) return result
  const since = new Date(now.getTime() - SPACING_DAYS * 86_400_000)
  const brands = await pool.query<{ id: string }>('select app.brands_with_auto_plan() as id')
  for (const { id: brandId } of brands.rows) {
    try {
      const recent = await withBrand(pool, brandId, (client) =>
        client.query(
          `select 1 from app.idea where brand_id = $1 and source = 'weekly' and created_at >= $2 limit 1`,
          [brandId, since],
        ),
      )
      if (recent.rows.length > 0) {
        result.alreadyAsked += 1
        continue
      }
      await askForIdeas(pool, deps, brandId, null, { kind: 'ideas', brief: WEEKLY_BRIEF })
      result.asked += 1
    } catch (error) {
      result.skipped.push({ brandId, code: error instanceof AppError ? error.code : 'failed' })
    }
  }
  return result
}
