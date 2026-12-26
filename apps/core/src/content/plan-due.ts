import { withBrand, type Pool } from '@mkt/db'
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

// The 1st to the 7th of the month in India: the days the monthly website check may start.
export const isMonthlyCheckDayIst = (now: Date): boolean => istDay(now).date.getUTCDate() <= 7

// The moment this month began in India (midnight on the 1st, India time).
export const monthStartIst = (now: Date): Date => {
  const { date } = istDay(now)
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) - IST_OFFSET_MS)
}

// What the owner reads when the weekly tick refused a brand (the code stays in the log and the result).
const REFUSALS: Record<string, string> = {
  no_brief: 'The strategy brief is not approved yet, so the week was not planned.',
  brand_stopped: 'Everything is stopped for this brand, so the week was not planned.',
  agent_unavailable: 'The writing agents are not available, so the week was not planned.',
  agent_not_released:
    'The writer is being updated, so the week was not planned. It is tried again when the owner has released it.',
  facts_needed: 'No fact is confirmed yet, so the week was not planned. Confirm one first.',
  brand_not_active: 'This brand is not active, so the week was not planned.',
}
const REFUSAL_OTHER = 'The week could not be planned by itself. Plan it from Calendar.'

// The note is the brand's own column: set to the reason when the tick refuses, cleared when it plans or finds the
// week planned. Its own short transaction, after the planning one has ended.
// A note that changes is audited (action content.auto_plan_note_set, the sentence in the detail); one that stays as it
// was writes nothing.
async function setNote(
  pool: Pool,
  deps: Pick<ContentDeps, 'audit'>,
  brandId: string,
  note: string | null,
): Promise<void> {
  try {
    await withBrand(pool, brandId, async (client) => {
      const changed = await client.query(
        'update app.brand set auto_plan_note = $2 where id = $1 and auto_plan_note is distinct from $2',
        [brandId, note],
      )
      if ((changed.rowCount ?? 0) > 0)
        await deps.audit.record(
          {
            action: 'content.auto_plan_note_set',
            actor: null,
            actorKind: 'system',
            brandId,
            subject: brandId,
            outcome: 'success',
            detail: { note },
          },
          client,
        )
    })
  } catch {
    // The note is a courtesy: a failure to write it must not stop the other brands.
  }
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
      await setNote(pool, deps, brandId, null)
    } catch (error) {
      const code = error instanceof AppError ? error.code : 'failed'
      result.skipped.push({ brandId, code })
      await setNote(pool, deps, brandId, REFUSALS[code] ?? REFUSAL_OTHER)
    }
  }
  return result
}
