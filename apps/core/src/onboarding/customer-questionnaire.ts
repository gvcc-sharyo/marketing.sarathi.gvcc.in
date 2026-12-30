import { withBrand, type Pool, type PoolClient } from '@mkt/db'
import { ACCOUNTS_PART, CUSTOMER_PARTS } from '@mkt/shared'
import { AppError } from '../errors.ts'
import { boughtPlatforms } from '../routes/accounts.ts'
import type { AuditSink } from '../ports.ts'
import { confirmCustomerFacts } from './customer-facts.ts'
import { asText } from './input-text.ts'
import { finishQuestionnaire, saveAnswer } from './questionnaire.ts'

// The self-serve customer's own questionnaire (docs/mockups/customer-questionnaire.html). The questions are fixed
// (shared CUSTOMER_PARTS) and stored in the same tables as the owner-run questionnaire, with no run behind them, so
// answers save and finish the same way: each becomes an owner statement and, on a profile key, a profile item.
// Open only to a self-serve business whose order is paid, and only to someone who may edit its profile.

interface Gate {
  brandName: string
  siteUrl: string | null
}

async function gate(client: PoolClient, brandId: string): Promise<Gate> {
  const brand = await client.query<{ name: string; self_serve: boolean; site_url: string | null }>(
    'select name, self_serve, site_url from app.brand where id = $1',
    [brandId],
  )
  const row = brand.rows[0]
  if (!row?.self_serve) {
    throw new AppError(409, 'not_self_serve', 'This business is set up by the platform team, not by you.')
  }
  const paid = await client.query(
    `select 1 from app.checkout_order where brand_id = $1 and state = 'paid' limit 1`,
    [brandId],
  )
  if (paid.rows.length === 0) {
    throw new AppError(409, 'payment_needed', 'The questionnaire opens once your payment is confirmed.')
  }
  return { brandName: row.name, siteUrl: row.site_url }
}

// The current questionnaire; made, with its fixed questions and the suggestions we already hold, on first use.
async function ensureQuestionnaire(
  client: PoolClient,
  brandId: string,
  g: Gate,
): Promise<{ id: string; finishedAt: Date | null }> {
  // The brand's onboarding row (the owner's later steps hang off it); this one starts at the questionnaire.
  await client.query(
    `insert into app.onboarding (brand_id, step) values ($1, 'questionnaire') on conflict (brand_id) do nothing`,
    [brandId],
  )
  await client.query('select 1 from app.onboarding where brand_id = $1 for update', [brandId])
  const found = await client.query<{ id: string; run_id: string | null; finished_at: Date | null }>(
    `select id, run_id, finished_at from app.questionnaire where brand_id = $1
      order by created_at desc, id desc limit 1`,
    [brandId],
  )
  const current = found.rows[0]
  if (current) {
    if (current.run_id !== null) {
      throw new AppError(409, 'not_self_serve', 'This business is set up by the platform team, not by you.')
    }
    return { id: current.id, finishedAt: current.finished_at }
  }
  const profile = await client.query<{ key: string; value: unknown }>(
    `select distinct on (key) key, value from app.profile_item
      where brand_id = $1 and superseded_by is null order by key, created_at desc, id`,
    [brandId],
  )
  const known = new Map(profile.rows.map((r) => [r.key, asText(r.value)]))
  known.set('business_name', known.get('business_name') ?? g.brandName)
  const made = await client.query<{ id: string }>(
    'insert into app.questionnaire (brand_id, run_id) values ($1, null) returning id',
    [brandId],
  )
  let position = 0
  for (const part of CUSTOMER_PARTS) {
    for (const question of part.questions) {
      position += 1
      const suggestion = known.get(question.key) ?? null
      await client.query(
        `insert into app.question (brand_id, questionnaire_id, key, position, text, why, suggested_answer, options)
         values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          brandId,
          made.rows[0]!.id,
          question.key,
          position,
          question.text,
          question.why,
          suggestion,
          JSON.stringify(question.options),
        ],
      )
    }
  }
  return { id: made.rows[0]!.id, finishedAt: null }
}

export interface CustomerQuestionView {
  id: string
  key: string
  text: string
  why: string
  options: string[]
  long: boolean
  needed: boolean
  suggestedAnswer: string | null
  answer: string | null
}
export interface CustomerPartView {
  id: number
  // 'questions' are answered here; 'accounts' (part 6) is the choice of an account for each platform bought.
  kind: 'questions' | 'accounts'
  title: string
  blurb: string
  needed: boolean
  done: boolean
  answered: number
  questions: CustomerQuestionView[]
}
export interface CustomerQuestionnaireView {
  parts: CustomerPartView[]
  answered: number
  total: number
  canStart: boolean
  finished: boolean
  savedAt: string | null
  siteUrl: string | null
  // What the customer paid for (the latest paid order), so the screen can say "Paid" and why these parts are shown.
  paid: { totalInrMicros: string; labels: string[] } | null
}

export async function readCustomerQuestionnaire(
  pool: Pool,
  brandId: string,
): Promise<CustomerQuestionnaireView> {
  return withBrand(pool, brandId, async (client) => {
    const g = await gate(client, brandId)
    const z = await ensureQuestionnaire(client, brandId, g)
    const rows = await client.query<{
      id: string
      key: string
      suggested_answer: string | null
      answer: string | null
      answered_at: Date | null
    }>(
      `select q.id, q.key, q.suggested_answer, a.value as answer, a.answered_at
         from app.question q left join app.answer a on a.brand_id = q.brand_id and a.question_id = q.id
        where q.brand_id = $1 and q.questionnaire_id = $2 order by q.position`,
      [brandId, z.id],
    )
    const byKey = new Map(rows.rows.map((r) => [r.key, r]))
    let savedAt: Date | null = null
    for (const r of rows.rows)
      if (r.answered_at && (!savedAt || r.answered_at > savedAt)) savedAt = r.answered_at
    const parts: CustomerPartView[] = CUSTOMER_PARTS.map((part) => {
      const questions = part.questions.flatMap((def) => {
        const row = byKey.get(def.key)
        return row
          ? [
              {
                id: row.id,
                key: def.key,
                text: def.text,
                why: def.why,
                options: def.options,
                long: def.long,
                needed: def.needed,
                suggestedAnswer: row.suggested_answer,
                answer: row.answer,
              },
            ]
          : []
      })
      const needed = questions.some((x) => x.needed)
      const answered = questions.filter((x) => x.answer !== null && x.answer.trim() !== '').length
      const done = questions.filter((x) => x.needed).every((x) => x.answer !== null && x.answer.trim() !== '')
      return {
        id: part.id,
        kind: 'questions',
        title: part.title,
        blurb: part.blurb,
        needed,
        done,
        answered,
        questions,
      }
    })
    // Part 6: every platform bought needs a choice, GVCC's account or the customer's own.
    const platforms = await boughtPlatforms(client, brandId)
    if (platforms.length > 0) {
      const linked = await client.query<{ platform: string }>(
        'select platform from app.account_link where brand_id = $1',
        [brandId],
      )
      const have = new Set(linked.rows.map((l) => l.platform))
      const chosen = platforms.filter((p) => have.has(p.key)).length
      parts.push({
        id: ACCOUNTS_PART.id,
        kind: 'accounts',
        title: ACCOUNTS_PART.title,
        blurb: ACCOUNTS_PART.blurb,
        needed: true,
        done: chosen === platforms.length,
        answered: chosen,
        questions: [],
      })
    }
    const order = await client.query<{ id: string; total_inr_micros: string }>(
      `select id, total_inr_micros::text from app.checkout_order where brand_id = $1 and state = 'paid' and kind = 'services'
        order by paid_at desc, id desc limit 1`,
      [brandId],
    )
    let paid: CustomerQuestionnaireView['paid'] = null
    if (order.rows[0]) {
      const lines = await client.query<{ label: string }>(
        `select label from app.checkout_order_line where brand_id = $1 and order_id = $2 order by label`,
        [brandId, order.rows[0].id],
      )
      paid = { totalInrMicros: order.rows[0].total_inr_micros, labels: lines.rows.map((l) => l.label) }
    }
    return {
      parts,
      paid,
      answered: parts.reduce((n, p) => n + p.answered, 0),
      total: rows.rows.length,
      canStart: parts.every((p) => p.done),
      finished: z.finishedAt !== null,
      savedAt: savedAt ? savedAt.toISOString() : null,
      siteUrl: g.siteUrl,
    }
  })
}

// An answer to one of this business's own fixed questions; anything else is not found.
export async function saveCustomerAnswer(
  pool: Pool,
  input: { brandId: string; questionId: string; value: string; actor: { userId: string } },
): Promise<{ answered: boolean }> {
  await withBrand(pool, input.brandId, async (client) => {
    await gate(client, input.brandId)
    const own = await client.query(
      `select 1 from app.question q join app.questionnaire z on z.brand_id = q.brand_id and z.id = q.questionnaire_id
        where q.brand_id = $1 and q.id = $2 and z.run_id is null`,
      [input.brandId, input.questionId],
    )
    if (own.rows.length === 0) throw new AppError(404, 'not_found', 'There is nothing at this address.')
  })
  return saveAnswer(pool, input)
}

// "Start my agents": needs the needed parts answered, then finishes like the owner-run questionnaire, and in the same
// transaction the answers about the business become its confirmed facts (customer-facts.ts).
export async function finishCustomerQuestionnaire(
  pool: Pool,
  deps: { audit: AuditSink; now?: () => Date },
  input: { brandId: string; actor: { userId: string } },
): Promise<{ answered: number; blank: number }> {
  const view = await readCustomerQuestionnaire(pool, input.brandId)
  if (view.finished) {
    throw new AppError(409, 'questionnaire_finished', 'You have already finished the questionnaire.')
  }
  if (!view.canStart) {
    throw new AppError(
      409,
      'needed_parts',
      'Answer the questions marked needed and choose your accounts before the agents start.',
    )
  }
  const now = (deps.now ?? (() => new Date()))()
  return finishQuestionnaire(pool, deps, input, (client) =>
    confirmCustomerFacts(client, deps, { brandId: input.brandId, now }),
  )
}
