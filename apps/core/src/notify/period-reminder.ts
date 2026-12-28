import { withBrand, type Pool } from '@mkt/db'
import { indiaDate } from '../payments/pricing.ts'
import { enqueueNotification } from './notifications.ts'

// Longer than the three-day window, so one window brings one reminder.
const ONCE_PER_MS = 4 * 86_400_000

// Queues the reminder that a paid month ends within three days (ruling R252). Returns how many.
export async function queuePeriodReminders(pool: Pool, now: Date, limit = 50): Promise<number> {
  const due = await pool.query<{ brand_id: string; user_id: string }>(
    'select brand_id, user_id from app.admins_due_period_reminder($1::date, $2, $3)',
    [indiaDate(now), new Date(now.getTime() - ONCE_PER_MS), limit],
  )
  for (const { brand_id: brandId, user_id: userId } of due.rows)
    await withBrand(pool, brandId, (client) =>
      enqueueNotification(client, { brandId, userId, kind: 'period_ending' }),
    )
  return due.rows.length
}
