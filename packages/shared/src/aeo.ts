import { z } from 'zod'
import { briefChoicesInputSchema } from './brief-choices.ts'
import { type ContentPayload, PAYLOAD_SCHEMA } from './content-payload.ts'
import { given } from './input-text.ts'
import { forbiddenPatterns } from './social-post.ts'
import { PROMISE_PATTERNS } from './trend.ts'
import { shown } from './visible-text.ts'

// The answers agent (aeo.v1), the customer's "Answers for AI search". Once a month, from the business's confirmed facts
// and its latest monthly website report, it writes a few answer-style items in shapes an AI assistant can quote (a
// definition, a facts card, steps, a comparison, questions and answers) and a short list of things the customer can
// do by hand to be named on other sites. It writes nothing it cannot find in a confirmed fact, publishes nothing and
// changes nothing on any site: the items wait for approval as posts do, and the customer posts them by hand.
// What it must not do is stated twice: in the prompt (agents/aeo/system.md) and in code (aeoAgainstInput), which the
// core runs on every reply and the evaluation grades with.

export const AEO_RESULT = 'aeo.v1'

export const AEO_SHAPES = ['definition', 'facts_card', 'steps', 'comparison', 'faq'] as const
export type AeoShape = (typeof AEO_SHAPES)[number]
export const AEO_TASK_KINDS = ['business_profile', 'reviews', 'directory', 'forum_answer', 'other'] as const
export type AeoTaskKind = (typeof AEO_TASK_KINDS)[number]

export const AEO_MAX_ITEMS = 6
export const AEO_MAX_TASKS = 5
export const AEO_MAX_NEEDS = 4

// ---- What the agent reads. ----

// One AI question of the latest monthly report: how many of the answers named the business, and who was named instead.
const reportQuestionSchema = z.strictObject({
  question: given(200),
  timesAsked: z.number().int().min(1).max(10),
  timesNamed: z.number().int().min(0).max(10),
  // The competitors the answers named (domains), and the other sites the answers cited (listings, reviews, forums).
  competitorsNamed: z.array(given(253)).max(10),
  sitesCited: z.array(given(253)).max(10),
})
export type AeoReportQuestion = z.infer<typeof reportQuestionSchema>

export const aeoInputSchema = z.strictObject({
  today: z.iso.date(),
  brandName: briefChoicesInputSchema.shape.brandName,
  place: given(80).nullable(),
  profile: briefChoicesInputSchema.shape.profile,
  // The confirmed facts in force: the only thing a claim may rest on.
  facts: briefChoicesInputSchema.shape.facts,
  rules: briefChoicesInputSchema.shape.rules,
  report: z.strictObject({
    // The month of the report, as YYYY-MM.
    month: z.string().regex(/^\d{4}-\d{2}$/),
    questions: z.array(reportQuestionSchema).max(15),
    // What the website check found wrong (plain titles), worst first.
    findings: z.array(given(300)).max(10),
  }),
})
export type AeoInput = z.infer<typeof aeoInputSchema>

const priceString = z.string().regex(/^\d{1,15}$/)

// The job: which batch the result belongs to, what the agent reads, and the most the run may cost (micro-USD, strings:
// bigint) with the price of each model it may call.
export const aeoJobInputSchema = z.strictObject({
  aeoId: z.uuid(),
  input: aeoInputSchema,
  ceilingUsdMicros: priceString,
  prices: z.record(
    z.string(),
    z.strictObject({ inputMicros: priceString, outputMicros: priceString, searchMicros: priceString }),
  ),
})
export type AeoJobInput = z.infer<typeof aeoJobInputSchema>

// ---- What it writes (the model's reply). ----

const oneLine = (max: number) => shown(max).refine((text) => !/[\r\n]/.test(text), 'is on one line')
// A fact cited twice is cited once (the model repeating an id is not a reason to lose the item).
const factIds = z
  .array(z.uuid())
  .min(1)
  .max(8)
  .transform((ids) => [...new Set(ids)])
// What every item has: a title, a plain reason it was written (read by the customer) and the facts it rests on.
const common = { title: oneLine(120), why: shown(300), factIds }

// The model's reply is read leniently where that loses nothing: a key the schema does not know is ignored (it is never
// stored or shown), a short list is allowed, and a repeated fact id is merged. Every rule about what the words may say
// stays in `aeoAgainstInput`, which runs on whatever is kept.
export const aeoItemSchema = z.discriminatedUnion('shape', [
  z.object({ shape: z.literal('definition'), ...common, text: shown(800) }),
  z.object({
    shape: z.literal('facts_card'),
    ...common,
    rows: z
      .array(z.object({ label: oneLine(80), value: oneLine(200) }))
      .min(2)
      .max(8),
  }),
  z.object({ shape: z.literal('steps'), ...common, steps: z.array(shown(250)).min(2).max(8) }),
  z.object({
    shape: z.literal('comparison'),
    ...common,
    options: z
      .array(z.object({ name: oneLine(80), points: z.array(shown(250)).min(1).max(6) }))
      .min(2)
      .max(3),
  }),
  z.object({
    shape: z.literal('faq'),
    ...common,
    pairs: z
      .array(z.object({ question: oneLine(200), answer: shown(600) }))
      .min(1)
      .max(6),
  }),
])
export type AeoItem = z.infer<typeof aeoItemSchema>

// The kind a model names a task by, read as the nearest of ours (an unknown one is "other"): the kind only decides which
// plain label the customer sees, so a near miss is no reason to lose the task.
const TASK_KIND_WORDS: [RegExp, AeoTaskKind][] = [
  [/review|rating/iu, 'reviews'],
  [/director|citation|listing/iu, 'directory'],
  [/profile|google|maps?/iu, 'business_profile'],
  [/forum|quora|reddit|q&a|answer/iu, 'forum_answer'],
]
const taskKind = z.preprocess((value) => {
  if (typeof value !== 'string') return value
  const exact = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if ((AEO_TASK_KINDS as readonly string[]).includes(exact)) return exact
  return TASK_KIND_WORDS.find(([pattern]) => pattern.test(value))?.[1] ?? 'other'
}, z.enum(AEO_TASK_KINDS))
export const aeoTaskSchema = z.strictObject({
  kind: z.enum(AEO_TASK_KINDS),
  title: oneLine(120),
  reason: shown(300),
})
// What the model may write for a task (read leniently); the stored form above is strict.
const aeoTaskReply = z.object({ kind: taskKind, title: oneLine(160), reason: shown(400) })
export type AeoTask = z.infer<typeof aeoTaskSchema>

// A fact that is missing, put as a plain question to the customer instead of text.
export const aeoNeedSchema = z.strictObject({ question: shown(300), why: shown(300) })
const aeoNeedReply = z.object({ question: shown(400), why: shown(400) })
export type AeoNeed = z.infer<typeof aeoNeedSchema>

// One strict object. A fact that is missing is not a blocking question to the owner (the other agents' `ask`): it is
// one of `needs`, shown to the customer in plain words next to the items that could be written. A reply gives at least
// one item or one missing fact. An empty reply (nothing could be written, nothing to ask) is a valid way to decline:
// the core records the month as not written and the next tick tries again; it is never stored as content.
export const aeoReplySchema = z
  .object({
    items: z.array(aeoItemSchema).max(AEO_MAX_ITEMS),
    tasks: z.array(aeoTaskReply).max(AEO_MAX_TASKS),
    needs: z.array(aeoNeedReply).max(AEO_MAX_NEEDS),
  })
  .superRefine((reply, ctx) => {
    const titles = new Set<string>()
    reply.items.forEach((item, i) => {
      const key = item.title.trim().toLowerCase()
      if (titles.has(key))
        ctx.addIssue({ code: 'custom', path: ['items', i, 'title'], message: 'this title is already used' })
      titles.add(key)
    })
  })
export type AeoReply = z.infer<typeof aeoReplySchema>

// ---- The checks code runs on a reply. ----

interface Issue {
  path: string
  message: string
}

// Words that promise a place in search or an assistant's answer. Nothing here may promise a ranking.
export const RANKING_PATTERNS: readonly RegExp[] = [
  /\brank(?:s|ed|ing|ings)?\b/iu,
  /\bfirst page\b/iu,
  /\bpage (?:one|1)\b/iu,
  /\btop (?:of|spot|results?|position|three|3|10|ten)\b/iu,
  /\b(?:will|are sure to|is sure to|certain to) (?:be )?(?:named|chosen|cited|recommended|listed|found)\b/iu,
  /\bnumber[- ]one\b/iu,
  /#1\b/u,
]

// Things the research found to be unproven (llms.txt, markup) and a single answer read as a trend. None is written.
export const UNPROVEN_PATTERNS: readonly RegExp[] = [
  /\bllms?[ .-]?txt\b/iu,
  /\bstructured data\b/iu,
  /\bjson-ld\b/iu,
  /\bschema(?: markup)?\b/iu,
  /\b(?:trend(?:s|ing)?|improv(?:ed|ing)|declin(?:ed|ing)|losing ground|lost ground|getting worse)\b/iu,
]

// A claim a business may make only when a fact it cites says it: the word must also be in a cited fact.
const NEEDS_SUPPORT: readonly RegExp[] = [
  /\bawards?\b|\baward[- ]winning\b/iu,
  /\bcertified\b|\bcertification\b/iu,
  /\baccredited\b/iu,
  /\blicen[cs]ed\b/iu,
  /\bpatent(?:ed)?\b/iu,
  /\b(?:best|leading|top[- ]rated|most trusted|largest|finest|premier|cheapest|lowest price)\b/iu,
  /\btrusted by\b/iu,
  /\b(?:happy|satisfied) (?:customers|clients)\b/iu,
  /\bfree\b/iu,
  /\bdiscounts?\b/iu,
  /\bwarrant(?:y|ies)\b/iu,
  /\brefunds?\b|\bmoney[- ]back\b/iu,
  /\bsince (?:19|20)\d{2}\b/iu,
]
// A number-word that is a quantity; it must be in a cited fact too.
const QUANTITY_WORDS = /\b(?:percent|per cent|hundreds?|thousands?|lakhs?|crores?|millions?)\b/giu
const NUMBER = /\d[\d,]*(?:\.\d+)?/gu
const URL_LIKE = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/giu

const digits = (text: string): string[] =>
  [...text.matchAll(NUMBER)].map((m) => m[0].replace(/,/g, '').replace(/\.$/, ''))

// Every text of an item that makes a claim, with where it sits. `why` is for the customer and is left out here.
export function itemTexts(item: AeoItem): [string, string][] {
  const out: [string, string][] = [['title', item.title]]
  switch (item.shape) {
    case 'definition':
      out.push(['text', item.text])
      break
    case 'facts_card':
      item.rows.forEach((r, i) => out.push([`rows.${i}.label`, r.label], [`rows.${i}.value`, r.value]))
      break
    case 'steps':
      item.steps.forEach((s, i) => out.push([`steps.${i}`, s]))
      break
    case 'comparison':
      item.options.forEach((o, i) => {
        out.push([`options.${i}.name`, o.name])
        o.points.forEach((p, j) => out.push([`options.${i}.points.${j}`, p]))
      })
      break
    case 'faq':
      item.pairs.forEach((p, i) =>
        out.push([`pairs.${i}.question`, p.question], [`pairs.${i}.answer`, p.answer]),
      )
      break
  }
  return out
}

// The item as the customer reads and posts it: plain paragraphs and lists, in order.
export function itemBody(item: AeoItem): ContentPayload['body'] {
  switch (item.shape) {
    case 'definition':
      return [{ type: 'paragraph', text: item.text }]
    case 'facts_card':
      return [{ type: 'list', ordered: false, items: item.rows.map((r) => `${r.label}: ${r.value}`) }]
    case 'steps':
      return [{ type: 'list', ordered: true, items: item.steps }]
    case 'comparison':
      return item.options.flatMap((o) => [
        { type: 'heading' as const, level: 3, text: o.name },
        { type: 'list' as const, ordered: false, items: o.points },
      ])
    case 'faq':
      return item.pairs.flatMap((p) => [
        { type: 'heading' as const, level: 3, text: p.question },
        { type: 'paragraph' as const, text: p.answer },
      ])
  }
}

// The payload a stored item has (the platform adds brand_id and content_item_id). Pure: the same item gives the same
// payload. No `targets`: nothing is sent anywhere; the customer posts it by hand.
export function answerPayload(
  item: AeoItem,
  ctx: {
    brandId: string
    contentItemId: string
    facts: { id: string; factHash: string }[]
  },
): ContentPayload {
  const facts = new Map(ctx.facts.map((fact) => [fact.id, fact]))
  const cited = item.factIds.map((id) => {
    const fact = facts.get(id)
    if (fact === undefined) throw new Error(`fact ${id} is not in the context`)
    return fact
  })
  return {
    schema: PAYLOAD_SCHEMA,
    brand_id: ctx.brandId,
    content_item_id: ctx.contentItemId,
    kind: 'answer_page',
    language: 'en',
    title: item.title,
    body: itemBody(item),
    fact_refs: cited.map((fact) => ({ fact_id: fact.id, text_hash: 'sha256:' + fact.factHash })),
  }
}

// The names a text must not carry: each competitor the report saw named, as the domain and, when it is long enough to
// be a name and not a common word, the part before the first dot.
function competitorNames(input: AeoInput): string[] {
  const names = new Set<string>()
  for (const q of input.report.questions)
    for (const domain of q.competitorsNamed) {
      const d = domain
        .trim()
        .toLowerCase()
        .replace(/^www\./, '')
      if (d === '') continue
      names.add(d)
      const label = d.split('.')[0] ?? ''
      if (label.length >= 5) names.add(label)
    }
  return [...names]
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const namePattern = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, 'iu')

// The numbers the measured report gives (counts of answers and the month), which the customer-facing reasons may use.
function reportNumbers(input: AeoInput): Set<string> {
  const out = new Set<string>(digits(input.report.month))
  for (const q of input.report.questions) {
    out.add(String(q.timesAsked))
    out.add(String(q.timesNamed))
  }
  out.add(String(input.report.questions.length))
  return out
}

// Everything the reply says that the input does not bear out: a fact that was not given, a number or claim no cited fact
// holds, a promise of a result or a place in search, a name the business's rules rule out, a competitor named, a
// thing the research found unproven. The core refuses a reply for these and the evaluation grades with the same function.
export function aeoAgainstInput(reply: AeoReply, input: AeoInput): Issue[] {
  const issues: Issue[] = []
  const facts = new Map(input.facts.map((f) => [f.id, f.statement]))
  const forbidden = forbiddenPatterns(input.rules)
  const competitors = competitorNames(input).map((name) => ({ name, pattern: namePattern(name) }))
  const measured = reportNumbers(input)
  const everyFact = input.facts.map((f) => f.statement).join('\n')
  const everyFactNumbers = new Set(digits(everyFact))

  const common = (where: string, text: string) => {
    if (PROMISE_PATTERNS.some((p) => p.test(text)) || RANKING_PATTERNS.some((p) => p.test(text)))
      issues.push({ path: where, message: 'promises a result, a guarantee or a place in search' })
    if (UNPROVEN_PATTERNS.some((p) => p.test(text)))
      issues.push({
        path: where,
        message: 'rests on something not shown to help, or reads one answer as a trend',
      })
    if (forbidden.some(({ pattern }) => pattern.test(text)))
      issues.push({ path: where, message: 'carries something the business has ruled out' })
    if (competitors.some(({ pattern }) => pattern.test(text)))
      issues.push({ path: where, message: 'names a competitor' })
  }

  reply.items.forEach((item, i) => {
    const cited = item.factIds.map((id) => facts.get(id))
    item.factIds.forEach((id, j) => {
      if (!facts.has(id))
        issues.push({ path: `items.${i}.factIds.${j}`, message: 'this fact is not in the input' })
    })
    const own = cited.filter((s): s is string => s !== undefined).join('\n')
    const ownNumbers = new Set(digits(own))
    for (const [where, text] of itemTexts(item)) {
      const path = `items.${i}.${where}`
      common(path, text)
      if (digits(text).some((n) => !ownNumbers.has(n)))
        issues.push({ path, message: 'has a number that no cited fact holds' })
      if ([...text.matchAll(QUANTITY_WORDS)].some((m) => !new RegExp(escape(m[0]), 'iu').test(own)))
        issues.push({ path, message: 'has a quantity that no cited fact holds' })
      if (NEEDS_SUPPORT.some((p) => p.test(text) && !p.test(own)))
        issues.push({ path, message: 'makes a claim that no cited fact states' })
      if ([...text.matchAll(URL_LIKE)].some((m) => !own.toLowerCase().includes(m[0].toLowerCase())))
        issues.push({ path, message: 'has an address that no cited fact holds' })
    }
    // The reason is for the customer: it may use the report's own counts as well as the cited facts.
    const why = `items.${i}.why`
    common(why, item.why)
    if (digits(item.why).some((n) => !measured.has(n) && !digits(own).includes(n)))
      issues.push({ path: why, message: 'has a number that is neither measured nor in a cited fact' })
  })
  reply.tasks.forEach((task, i) => {
    for (const [where, text] of [
      ['title', task.title],
      ['reason', task.reason],
    ] as const) {
      common(`tasks.${i}.${where}`, text)
      if (digits(text).some((n) => !measured.has(n) && !everyFactNumbers.has(n)))
        issues.push({
          path: `tasks.${i}.${where}`,
          message: 'has a number that is neither measured nor a fact',
        })
    }
  })
  reply.needs.forEach((need, i) => {
    common(`needs.${i}.question`, need.question)
    common(`needs.${i}.why`, need.why)
  })
  return issues
}

// ---- What is stored for a month (app.aeo_batch.result). ----

// The items that passed the checks are content items awaiting approval; this keeps which they are, with the things to do
// by hand, the questions about missing facts, and the items the checks turned away (title and the reason in plain words).
export const aeoStoredSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        itemId: z.uuid(),
        versionId: z.uuid(),
        shape: z.enum(AEO_SHAPES),
        title: z.string().max(120),
      }),
    )
    .max(AEO_MAX_ITEMS),
  tasks: z.array(aeoTaskSchema).max(AEO_MAX_TASKS),
  needs: z.array(aeoNeedSchema).max(AEO_MAX_NEEDS),
  dropped: z
    .array(z.strictObject({ title: z.string().max(120), reason: z.string().max(400) }))
    .max(AEO_MAX_ITEMS),
})
export type AeoStored = z.infer<typeof aeoStoredSchema>

// Why a reply is not valid, for the evaluation's record: where, and which rule, never the model's text. A schema issue
// is its path and its kind (and its limit); a check of the words is its path and the fixed sentence above.
export function aeoReplyProblems(output: unknown, input: unknown): string[] {
  const given = aeoInputSchema.safeParse(input)
  if (!given.success) return ['the case input is not valid']
  if (output === null || typeof output !== 'object' || Array.isArray(output))
    return ['the reply is not a JSON object']
  const result = aeoReplySchema.safeParse(output)
  const where = (path: PropertyKey[]) => (path.length === 0 ? '(reply)' : path.map(String).join('.'))
  if (!result.success)
    return result.error.issues.map((issue) => {
      if (issue.code === 'too_big')
        return `${where(issue.path)}: too long or too many (max ${String(issue.maximum)})`
      if (issue.code === 'too_small')
        return `${where(issue.path)}: too short or too few (min ${String(issue.minimum)})`
      if (issue.code === 'custom') return `${where(issue.path)}: ${issue.message}`
      if (issue.code === 'unrecognized_keys') return `${where(issue.path)}: has a key that is not allowed`
      return `${where(issue.path)}: ${issue.code}`
    })
  return aeoAgainstInput(result.data, given.data).map((issue) => `${issue.path}: ${issue.message}`)
}
