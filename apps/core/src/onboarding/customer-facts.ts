import type { PoolClient } from '@mkt/db'
import type { QuestionKey } from '@mkt/shared'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { factKey, OWN_TEXT_MAX } from './facts-rules.ts'
import { clip } from './input-text.ts'
import { decideWithin, insertSuggestion, lockOnboarding, refuseActiveFactTwin } from './suggestions.ts'

// A self-serve customer's own questionnaire answers as confirmed facts (owner decision, 2026-12-25). No one runs the
// facts and rules step for a self-serve business, so the answers the customer typed and confirmed by finishing the
// questionnaire are what its facts rest on. Each answer to a question about the business itself becomes one fact,
// worded "<what it is>: <the answer>.", citing the owner statement the finish made of that answer, accepted through
// the decision path as an own addition by the person who finished, with a review date 90 days on. The answers about
// whom to reach, the next step, competitors, the voice, what never to say and the dates not to post are preferences
// and rules, not facts: they are left as they are.

// The questions whose answers are facts about the business, and what each fact is called.
const FACT_LABELS: Partial<Record<QuestionKey, string>> = {
  business_name: 'Business name',
  what_they_sell: 'What the business sells',
  main_products: 'Main products and services',
  certifications: 'Certifications, awards and licences',
  places_served: 'Places served',
  differentiators: 'What only this business sells',
}
const FACT_KEYS = Object.keys(FACT_LABELS)
// Marks the fact as the customer's: it is the why of the suggestion the fact was confirmed from.
export const CUSTOMER_WHY =
  'Stated by the customer in their questionnaire, and confirmed when they finished it.'
const REVIEW_DAYS = 90
// An answer that says there is nothing to state ("none", "n/a", "-") is not a fact.
const NOTHING = /^(none|no|nil|nothing|n\/?a|not applicable|-+)[.!]?$/i

// One short plain sentence: the label, then the answer on one line (its lines joined by "; "), ending in a full stop,
// at most OWN_TEXT_MAX characters (a longer one is cut at a word and ends in "…"). Null when nothing is left.
export function customerFactStatement(key: string, answer: string): string | null {
  const label = FACT_LABELS[key as QuestionKey]
  if (!label) return null
  const text = answer
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/\s+/g, ' ')
        .replace(/[,;]+$/, ''),
    )
    .filter((line) => line !== '')
    .join('; ')
  if (text === '' || NOTHING.test(text)) return null
  const whole = `${label}: ${text}${/[.!?…]$/.test(text) ? '' : '.'}`
  if (whole.length <= OWN_TEXT_MAX) return whole
  const cut = clip(whole, OWN_TEXT_MAX - 1) ?? ''
  const atWord = cut.lastIndexOf(' ') > label.length + 2 ? cut.slice(0, cut.lastIndexOf(' ')) : cut
  return `${atWord.replace(/[\s,;:.]+$/, '')}…`
}

// Inside the caller's transaction, and safe to run again: an answer already turned into a fact suggestion (its owner
// statement is cited by one) is not turned again, and a fact already in force with the same wording is skipped, not
// refused. Does nothing for a business the platform team runs, or before the customer's questionnaire is finished.
export async function confirmCustomerFacts(
  client: PoolClient,
  deps: { audit: AuditSink },
  input: { brandId: string; now: Date },
): Promise<{ confirmed: number }> {
  await lockOnboarding(client, input.brandId)
  const brand = await client.query<{ self_serve: boolean }>(
    'select self_serve from app.brand where id = $1',
    [input.brandId],
  )
  if (!brand.rows[0]?.self_serve) return { confirmed: 0 }
  const finished = await client.query<{ id: string; finished_by: string | null }>(
    `select id, finished_by from app.questionnaire
      where brand_id = $1 and run_id is null and finished_at is not null
      order by finished_at desc, created_at desc, id desc limit 1`,
    [input.brandId],
  )
  const questionnaire = finished.rows[0]
  if (!questionnaire?.finished_by) return { confirmed: 0 }
  const answers = await client.query<{ key: string; value: string; source_id: string }>(
    `select q.key, a.value, a.source_id
       from app.question q join app.answer a on a.brand_id = q.brand_id and a.question_id = q.id
      where q.brand_id = $1 and q.questionnaire_id = $2 and a.source_id is not null and q.key = any($3::text[])
      order by q.position`,
    [input.brandId, questionnaire.id, FACT_KEYS],
  )
  if (answers.rows.length === 0) return { confirmed: 0 }
  const turned = await client.query<{ id: string }>(
    `select distinct unnest(source_ids)::text as id from app.suggestion
      where brand_id = $1 and step = 'fact' and source_ids && $2::uuid[]`,
    [input.brandId, answers.rows.map((a) => a.source_id)],
  )
  const done = new Set(turned.rows.map((r) => r.id))
  const reviewDate = new Date(input.now.getTime() + REVIEW_DAYS * 86_400_000).toISOString().slice(0, 10)
  let confirmed = 0
  for (const answer of answers.rows) {
    if (done.has(answer.source_id)) continue
    const statement = customerFactStatement(answer.key, answer.value)
    if (!statement) continue
    try {
      await refuseActiveFactTwin(client, input.brandId, statement)
    } catch (error) {
      if (error instanceof AppError && error.code === 'already_confirmed') continue
      throw error
    }
    const suggestionId = await insertSuggestion(client, input.brandId, null, {
      step: 'fact',
      key: factKey(statement),
      proposed: { statement, reviewDate },
      why: CUSTOMER_WHY,
      sourceIds: [answer.source_id],
      confidence: 'found',
    })
    await decideWithin(client, deps, {
      brandId: input.brandId,
      suggestionId,
      decision: 'accepted',
      actor: { userId: questionnaire.finished_by },
      ownAddition: true,
    })
    confirmed += 1
  }
  return { confirmed }
}
