import { withBrand, type Pool } from '@mkt/db'
import { enqueueNotification } from './notifications.ts'

// Ruling R250: well inside three months, so a late timer or a slow mail server does not push anyone past it.
export const REMIND_AFTER_MS = 80 * 86_400_000

// Queues the reminder for those now due, at most `limit` a time; the notification tick sends it. Returns how many.
export async function queueRulesReminders(pool: Pool, now: Date, limit = 50): Promise<number> {
  const due = await pool.query<{ brand_id: string; user_id: string }>(
    'select brand_id, user_id from app.members_due_rules_reminder($1, $2)',
    [new Date(now.getTime() - REMIND_AFTER_MS), limit],
  )
  for (const { brand_id: brandId, user_id: userId } of due.rows)
    await withBrand(pool, brandId, (client) =>
      enqueueNotification(client, { brandId, userId, kind: 'rules_reminder' }),
    )
  return due.rows.length
}
