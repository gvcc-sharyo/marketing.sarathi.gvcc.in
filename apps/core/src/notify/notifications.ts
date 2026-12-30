import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { halfRate } from '../payments/gst.ts'
import { indiaDate } from '../payments/pricing.ts'
import { rupeesWithPaise } from '../payments/invoice-pdf.ts'
import { raiseAlert } from './alerts.ts'
import { errorName, overBudget, withSendTimeout, type NotifyDeps } from './ports.ts'
import { emailOf } from './recipients.ts'

// A notification is tried at most this many times; the last failure makes it `failed` and raises an alert.
export const MAX_ATTEMPTS = 5

// The wait after the nth failed attempt: 2^n minutes, at most 60 (the same policy as the alert retry).
export const notificationBackoffMs = (attempts: number): number =>
  Math.min(2 ** Math.min(attempts, 16), 60) * 60_000

export interface NewNotification {
  brandId: string
  userId: string
  kind: string
  subject?: { kind: string; id: string }
}

// Runs inside the caller's brand transaction, so the notification exists if and only if the change does.
// The state is `queued` (the enum of database schema 8.1 has no `pending`).
export async function enqueueNotification(client: PoolClient, n: NewNotification): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into app.notification (brand_id, user_id, kind, channel, subject_kind, subject_id)
     values ($1, $2, $3, 'email', $4, $5) returning id`,
    [n.brandId, n.userId, n.kind, n.subject?.kind ?? null, n.subject?.id ?? null],
  )
  return rows[0]!.id
}

interface Row {
  id: string
  user_id: string
  kind: string
  subject_kind: string | null
  subject_id: string | null
  attempts: number
}

// What a receipt says about its order: the invoice number and the tax in words. Null when the order is not found.
async function receiptFacts(client: PoolClient, orderId: string | null): Promise<string | null> {
  if (!orderId) return null
  const { rows } = await client.query<{
    invoice_no: string | null
    total: string
    gst: string
    gst_percent: number
    cgst: string | null
    sgst: string | null
    igst: string | null
    same_state: boolean
  }>(
    `select invoice_no, total_inr_micros::text as total, gst_inr_micros::text as gst, gst_percent,
            cgst_inr_micros::text as cgst, sgst_inr_micros::text as sgst, igst_inr_micros::text as igst,
            not customer_sez and coalesce(left(seller_gstin, 2) = customer_state_code, false) as same_state
       from app.checkout_order where id = $1`,
    [orderId],
  )
  const o = rows[0]
  if (!o) return null
  const tax =
    o.cgst !== null && o.sgst !== null && o.igst !== null
      ? !o.same_state
        ? `IGST at ${o.gst_percent}%, ${rupeesWithPaise(BigInt(o.igst))}`
        : `CGST at ${halfRate(o.gst_percent)}%, ${rupeesWithPaise(BigInt(o.cgst))}, and SGST at ${halfRate(o.gst_percent)}%, ${rupeesWithPaise(BigInt(o.sgst))}`
      : `GST at ${o.gst_percent}%, ${rupeesWithPaise(BigInt(o.gst))}`
  return [
    `You paid ${rupeesWithPaise(BigInt(o.total))}, which includes ${tax}.`,
    o.invoice_no ? `Your invoice number is ${o.invoice_no}.` : null,
  ]
    .filter((l) => l !== null)
    .join(' ')
}

// What the reminder says: the services whose paid month ends first, and the day. Null when none is still running.
async function periodEnding(
  client: PoolClient,
  today: string,
): Promise<{ brandId: string; names: string; day: string; next: string } | null> {
  const { rows } = await client.query<{ brand_id: string; names: string; day: string; next: string }>(
    `select b.brand_id, string_agg(s.name, ', ' order by s.sort) as names,
            to_char(b.period_end, 'FMDD FMMonth YYYY') as day,
            to_char(b.period_end + 1, 'FMDD FMMonth YYYY') as next
       from app.brand_service b join app.service s on s.key = b.service_key
      where b.state <> 'ended' and b.period_end >= $1::date
        -- AI content credit lasts 12 months: it does not end with the month it was ordered in.
        and b.service_key <> 'content'
      group by b.brand_id, b.period_end
      order by b.period_end
      limit 1`,
    [today],
  )
  const r = rows[0]
  return r ? { brandId: r.brand_id, names: r.names, day: r.day, next: r.next } : null
}

// The text of a notification names the kind of thing, never its content: the person opens the application.
async function messageFor(
  client: PoolClient,
  row: Row,
  origin: string,
  now: Date,
): Promise<{ subject: string; text: string }> {
  if (row.kind === 'period_ending') {
    const ending = await periodEnding(client, indiaDate(now))
    if (ending) {
      return {
        subject: `Your paid month ends on ${ending.day}`,
        text: [
          `Your paid month for ${ending.names} ends on ${ending.day}. Nothing is charged automatically.`,
          `After that day the scheduled work stops. To carry on, order again from ${ending.next}: ${origin}/b/${ending.brandId}/order`,
          'If you do not want to carry on, you do not need to do anything.',
        ].join('\n\n'),
      }
    }
  }
  // The one message that says what it is about: the law asks for the rules themselves, not a pointer to the app.
  if (row.kind === 'rules_reminder') {
    return {
      subject: 'A reminder of the rules for using the service',
      text: [
        'This reminder is sent about every three months. You do not need to do anything.',
        'Do not use the service to make, upload or publish anything that is unlawful, belongs to someone else, is obscene, harms a child, stirs up hatred, is false or misleading, or pretends to be another person.',
        'If the service terms or the privacy notice are broken, we may remove the content, and suspend or end your account at once. The person responsible may be punished under the law, and we report to the authorities any offence that must be reported.',
        `The service terms: ${origin}/terms`,
        `The privacy notice: ${origin}/privacy`,
      ].join('\n\n'),
    }
  }
  // A receipt says what happened, the invoice number and the tax charged; the invoice itself is in the application.
  if (row.kind === 'order_paid') {
    const orderId = row.subject_kind === 'order' ? row.subject_id : null
    const facts = await receiptFacts(client, orderId)
    const topUp = await client.query(`select 1 from app.checkout_order where id = $1 and kind = 'credit'`, [
      orderId,
    ])
    const [done, next] = topUp.rows.length
      ? [
          'your AI credit is added',
          'see your balance on Spending, and download your tax invoice from Account',
        ]
      : [
          'your services are being set up',
          'see your receipt, download your tax invoice from Account, and start the questionnaire',
        ]
    return {
      subject: 'Marketing Sarathi: payment received, here is your receipt',
      text: `Thank you. Your payment was received and ${done}.${facts ? ` ${facts}` : ''} Open Marketing Sarathi to ${next}.`,
    }
  }
  const what = row.subject_kind ? ` (${row.subject_kind})` : ''
  return {
    subject: `Marketing Sarathi: ${row.kind.replace(/_/g, ' ')}`,
    text: `Something needs your attention${what}: ${row.kind.replace(/_/g, ' ')}. Open Marketing Sarathi to see it.`,
  }
}

export interface DeliverResult {
  sent: number
  retried: number
  failed: number
}

// Sends the queued notifications (up to `limit`, oldest first), outside any caller transaction. Each is
// handled on its own: its row is locked for the send, so two deliverers never send the same one. A failure
// counts an attempt and sets when the next is due (2^attempts minutes, at most 60); the fifth makes it
// `failed` and raises a severity 2 alert. The log gets the error name
// only, never the address, the subject or the error message.
export async function deliverPending(
  pool: Pool,
  deps: NotifyDeps,
  limit: number,
  startedAt = Date.now(),
): Promise<DeliverResult> {
  const out: DeliverResult = { sent: 0, retried: 0, failed: 0 }
  const queued = await pool.query<{ id: string; brand_id: string }>(
    'select id, brand_id from app.pending_notifications($1, $2, $3)',
    [limit, MAX_ATTEMPTS, deps.clock.now()],
  )
  for (const { id, brand_id: brandId } of queued.rows) {
    if (overBudget(deps, startedAt)) break
    const outcome = await withBrand(pool, brandId, async (client) => {
      const found = await client.query<Row>(
        `select id, user_id, kind, subject_kind, subject_id, attempts from app.notification
          where id = $1 and state = 'queued' and attempts < $2
            and (next_attempt_at is null or next_attempt_at <= $3) for update skip locked`,
        [id, MAX_ATTEMPTS, deps.clock.now()],
      )
      const row = found.rows[0]
      if (!row) return 'skipped' as const
      try {
        const to = await emailOf(client, row.user_id)
        if (!to) throw Object.assign(new Error('recipient'), { name: 'RecipientNotFound' })
        const message = await messageFor(client, row, deps.publicOrigin ?? '', deps.clock.now())
        const receipt = await withSendTimeout(deps, () => deps.mailer.send({ to, ...message }))
        if (!receipt?.providerId)
          throw Object.assign(new Error('receipt'), { name: 'NoProviderConfirmation' })
        await client.query(
          `update app.notification set state = 'sent', provider_id = $2, sent_at = $3, attempts = attempts + 1
            where id = $1`,
          [id, receipt.providerId, deps.clock.now()],
        )
        return 'sent' as const
      } catch (error) {
        deps.logger?.warn({ err: errorName(error), notification: id }, 'notification not sent')
        const attempts = row.attempts + 1
        const last = attempts >= MAX_ATTEMPTS
        // A failed attempt waits 2^attempts minutes (at most 60) before the next; the last one is given up on.
        const next = last ? null : new Date(deps.clock.now().getTime() + notificationBackoffMs(attempts))
        await client.query(
          `update app.notification set attempts = $2, state = $3, next_attempt_at = $4 where id = $1`,
          [id, attempts, last ? 'failed' : 'queued', next],
        )
        return last ? ('failed' as const) : ('retried' as const)
      }
    })
    if (outcome === 'sent') out.sent += 1
    else if (outcome === 'retried') out.retried += 1
    else if (outcome === 'failed') {
      out.failed += 1
      // A failure to raise must not end the loop; the notification stays failed and is found by the next
      // attempt of whoever raises it again (the ref dedupes).
      try {
        await raiseAlert(pool, deps, {
          brandId,
          severity: 2,
          kind: 'notification_failed',
          ref: id,
          detail: { notificationId: id },
        })
      } catch (error) {
        deps.logger?.error(
          { err: errorName(error), notification: id },
          'alert for a failed notification not raised',
        )
      }
    }
  }
  return out
}
