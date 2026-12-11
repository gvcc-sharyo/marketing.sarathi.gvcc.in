import { z } from 'zod'
import { askSchema } from './agent-question.ts'
import { planSlotSchema } from './content-plan.ts'
import { briefChoicesInputSchema } from './brief-choices.ts'
import { type ContentPayload, PAYLOAD_SCHEMA } from './content-payload.ts'
import { given } from './input-text.ts'
import { shown } from './visible-text.ts'
import { POST_BACKGROUNDS, POST_LAYOUTS, type PostBackground, type PostLayout } from './post-visual.ts'

// A caption never runs past this, whatever the channel allows (the channels' own limits are higher).
export const CAPTION_MAX = 2200
// The least a score may be for a variant to win: 3 on a scale of 1 to 5.
export const PASS_MARK = 3

// ---- What both agents read besides the slot: the facts, the rules, the voice and the owner's examples. ----

const common = {
  today: z.iso.date(),
  brandName: briefChoicesInputSchema.shape.brandName,
  slot: planSlotSchema,
  facts: briefChoicesInputSchema.shape.facts,
  rules: briefChoicesInputSchema.shape.rules,
  // How the brand sounds, in the owner's words; null while none is given.
  voice: given(2000).nullable(),
  examples: z.array(z.strictObject({ kind: z.enum(['good', 'bad']), text: given(1000) })).max(10),
}

// ---- The variants one copywriter job writes (copywriter.v1). ----

// Only the caption may run over several lines; the rest is one line (a line break there would be refused when the
// version is stored, so it is refused here, as a reply the copywriter must write again).
const oneLine = (max: number) => shown(max).refine((text) => !/[\r\n]/.test(text), 'is on one line')

// What the owner's comment about the picture asks for, as choices from the fixed lists of the platform's own
// picture templates (R130): a background and a layout, each null when the comment does not touch it. Never free
// text: a value outside the lists makes the whole reply invalid.
export const visualChangeSchema = z.strictObject({
  background: z.enum(POST_BACKGROUNDS).nullable(),
  layout: z.enum(POST_LAYOUTS).nullable(),
})
export type VisualChange = z.infer<typeof visualChangeSchema>

const variantSchema = z.strictObject({
  caption: shown(CAPTION_MAX),
  hashtags: z.array(oneLine(40)).max(8),
  callToAction: oneLine(120),
  factIds: z
    .array(z.uuid())
    .min(1)
    .max(6)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'a fact is cited once' }),
  visual: z.strictObject({ headline: oneLine(80), subline: oneLine(120).nullable() }),
  // The id of a photo of the brand's library the writer chose from the input's `photos`; the core uses it only when
  // the photo is the brand's, in force, and its product is named in the post. Absent from older writers.
  photoId: z.uuid().nullable().optional(),
  // Set only when the owner's change request is about the picture (its background or its layout). Absent from older
  // writers.
  visualChange: visualChangeSchema.nullable().optional(),
})
export type PostVariant = z.infer<typeof variantSchema>

// What the owner may change in a waiting post: the three texts only. The picture, headline and cited facts stay as
// the writer made them; an edit that needs those is "Ask for changes". Same limits as a variant.
// `versionId` and `hash` name the version the person was looking at: an edit of anything else is refused (409
// stale_hash), so a change made meanwhile is never overwritten unseen (R84).
export const postEditSchema = z.strictObject({
  versionId: z.uuid(),
  hash: z.string().min(1).max(200),
  caption: shown(CAPTION_MAX),
  hashtags: z.array(oneLine(40)).max(8),
  callToAction: oneLine(120),
})
export type PostEdit = z.infer<typeof postEditSchema>

// Replacing the photo of a waiting post: the version and hash the person was looking at, and the library photo.
export const postPhotoSchema = z.strictObject({
  versionId: z.uuid(),
  hash: z.string().min(1).max(200),
  photoId: z.uuid(),
})
export type PostPhotoChange = z.infer<typeof postPhotoSchema>

// Making a post with a finished picture with the platform's own picture instead: the version and hash the person was
// looking at, and the picture choices (fixed lists) to apply; absent choices mean the ones the owner's comment asked.
export const postPlatformPictureSchema = z.strictObject({
  versionId: z.uuid(),
  hash: z.string().min(1).max(200),
  background: z.enum(POST_BACKGROUNDS).nullable().optional(),
  layout: z.enum(POST_LAYOUTS).nullable().optional(),
})
export type PostPlatformPicture = z.infer<typeof postPlatformPictureSchema>

// "Use this version again": the older version to copy, and the newest version and hash the person was looking at,
// which the new version supersedes (it must still wait, as for any edit).
export const postReuseSchema = z.strictObject({
  versionId: z.uuid(),
  hash: z.string().min(1).max(200),
  fromVersionId: z.uuid(),
})
export type PostReuse = z.infer<typeof postReuseSchema>

// Kinds one button may approve together, and the ones that never may (a brief, a campaign, an ad, a correction;
// budgets, contracts and verified facts are not content kinds, so no content route can ever carry them).
export const BULK_KINDS = ['social_post', 'article'] as const
export const NEVER_BULK_KINDS = ['strategy_brief', 'campaign', 'ad', 'correction'] as const

export const copywriterInputSchema = z.strictObject({
  ...common,
  profile: briefChoicesInputSchema.shape.profile,
  // The photos of the brand's library the post may use: ids, the product each shows and a description. No bytes.
  photos: z
    .array(z.strictObject({ id: z.uuid(), subject: given(120), alt: given(300) }))
    .max(40)
    .optional(),
  // Set when the owner asked for changes: what they said, and the variant they saw.
  change: z.strictObject({ comment: given(2000), previous: given(30000) }).nullable(),
})
export type CopywriterInput = z.infer<typeof copywriterInputSchema>

// Ruling: as every agent that may ask (R7), one strict object; either 2 to 3 variants or a question.
export const copywriterResultSchema = z
  .strictObject({
    variants: z.array(variantSchema).max(3),
    ask: askSchema.nullable(),
  })
  .superRefine((result, ctx) => {
    if (result.ask !== null) {
      if (result.variants.length > 0)
        ctx.addIssue({ code: 'custom', path: ['variants'], message: 'a result that asks holds no variants' })
      return
    }
    if (result.variants.length < 2)
      ctx.addIssue({ code: 'custom', path: ['variants'], message: 'two or three variants, or ask the owner' })
  })
export type CopywriterResult = z.infer<typeof copywriterResultSchema>

// The most a caption may be, by channel (the channel's own limit, capped at CAPTION_MAX).
const CAPTION_LIMITS: Record<string, number> = { instagram: 2200, facebook: 2200, linkedin: 2200 }
export const captionLimit = (channel: string): number =>
  CAPTION_LIMITS[channel.trim().toLowerCase()] ?? CAPTION_MAX

// The rule kinds that name a word, topic or claim the posts must not carry.
const FORBIDDING_KINDS = new Set([
  'forbidden_word',
  'forbidden_claim',
  'forbidden_topic',
  'competitor_not_named',
])
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const LETTER = '\\p{L}\\p{N}'

// The rule's text as a whole word (or phrase), whatever the case; null when there is nothing to look for.
export function forbiddenPattern(text: string): RegExp | null {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '')
    .map(escapeRegExp)
  if (words.length === 0) return null
  return new RegExp(`(?<![${LETTER}])${words.join('\\s+')}(?![${LETTER}])`, 'iu')
}

export type RuleLike = { kind: string; text: string }
export function forbiddenPatterns(rules: readonly RuleLike[]): { rule: RuleLike; pattern: RegExp }[] {
  return rules.flatMap((rule) => {
    if (!FORBIDDING_KINDS.has(rule.kind)) return []
    const pattern = forbiddenPattern(rule.text)
    return pattern === null ? [] : [{ rule, pattern }]
  })
}

type Issue = { path: string; message: string }

// The only thing the worker refuses a copywriter reply for besides its shape: a cited fact that is not in the
// input. A forbidden word, a second call to action or a long caption in one variant is that variant's reason to be
// dropped by the core's checks (which tell the copywriter why when it writes again), not a reason to lose the others.
export function copywriterFactIssues(result: CopywriterResult, input: CopywriterInput): Issue[] {
  const facts = new Set(input.facts.map((fact) => fact.id))
  return result.variants.flatMap((variant, i) =>
    variant.factIds.flatMap((id, j) =>
      facts.has(id) ? [] : [{ path: `variants.${i}.factIds.${j}`, message: 'this fact is not in the input' }],
    ),
  )
}

// Everything the variants say that their input does not bear out. Stricter than the worker's refusal: the
// evaluation grades with it, so a reply that would have a variant dropped does not pass.
export function copywriterAgainstInput(
  result: CopywriterResult,
  input: CopywriterInput,
): { path: string; message: string }[] {
  const errors: { path: string; message: string }[] = []
  const facts = new Set(input.facts.map((fact) => fact.id))
  const forbidden = forbiddenPatterns(input.rules)
  const limit = captionLimit(input.slot.channel)
  result.variants.forEach((variant, i) => {
    variant.factIds.forEach((id, j) => {
      if (!facts.has(id))
        errors.push({ path: `variants.${i}.factIds.${j}`, message: 'this fact is not in the input' })
    })
    if (variant.caption.length > limit)
      errors.push({ path: `variants.${i}.caption`, message: `the caption is over ${limit} characters` })
    const places: [string, string][] = [
      ['caption', variant.caption],
      ['callToAction', variant.callToAction],
      ['visual.headline', variant.visual.headline],
      ...(variant.visual.subline === null
        ? []
        : [['visual.subline', variant.visual.subline] as [string, string]]),
      ...variant.hashtags.map((tag, j): [string, string] => [`hashtags.${j}`, tag]),
    ]
    for (const [where, text] of places)
      for (const { pattern } of forbidden)
        if (pattern.test(text))
          errors.push({ path: `variants.${i}.${where}`, message: 'this text holds a word the rules forbid' })
  })
  return errors
}

// ---- Quality checks on the variants, by code (R140). ----
// Used by the evaluation only (its `schema_valid` check): a real post is never refused for these, but a writer that
// breaks them does not pass its evaluation, whatever the judge makes of the wording.

const WORD = new RegExp(`[${LETTER}]+`, 'gu')
// A crude stem, enough to match "certification" with "certifications" and "warranty" with "warranties".
function stem(word: string): string {
  const w = word.toLowerCase()
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`
  if (w.length > 3 && w.endsWith('es') && /(ch|sh|x|s|z)es$/.test(w)) return w.slice(0, -2)
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  return w
}
const FILLER = new Set(['the', 'and', 'our', 'with', 'for', 'from', 'that', 'this', 'its', 'are', 'was'])
// The words that carry meaning: numbers, and words of three letters or more that are not filler.
function keyWords(text: string): string[] {
  return (text.match(WORD) ?? [])
    .filter((w) => /^\p{N}+$/u.test(w) || (w.length >= 3 && !FILLER.has(w.toLowerCase())))
    .map(stem)
}
function firstSentence(text: string): string {
  const match = /^[\s\S]*?[.!?](?=\s|$)/.exec(text.trim())
  return match ? match[0] : text.trim()
}

// What the owner asked the post to lead with ("lead with the product test certifications", "start with the
// warranty"): the last meaningful word of that phrase, the thing named; null when the comment names no lead.
export function requestedLead(comment: string): string | null {
  const match = /\b(?:lead(?:ing)?|start(?:ing)?|open(?:ing)?|begin(?:ning)?)\s+with\s+([^.,;!?\n]+)/i.exec(
    comment,
  )
  if (!match) return null
  const words = keyWords(match[1]!.replace(/\b(?:and|but|then|so)\b[\s\S]*$/i, ''))
  return words.at(-1) ?? null
}

// Two forms of one word ("remover" and "removes", "certified" and "certification"): a shared start of five letters
// or more that is most of the shorter word. A different word ("warranty" and "certifications") never matches.
function sameWord(a: string, b: string): boolean {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1
  return n >= 5 && n >= Math.min(a.length, b.length) - 2
}

// The condition a fact puts on its claim ("depending on the film type", "subject to the fitting"): the clause from
// its marker to the end of the sentence; null when the fact has none.
const CONDITION = /\b(?:depending on|subject to|according to|varying by|varies by)\b[^.!?\n]*/i
const CLAIM_WORDS = new Set(['warranty', 'guarantee', 'certification'].map(stem))
const squash = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim()

export function copywriterQualityIssues(result: CopywriterResult, input: CopywriterInput): Issue[] {
  const issues: Issue[] = []
  const variants = result.variants
  // (i) Each variant is built around a different lead fact (the first id it cites), as far as the facts about the
  // topic allow. Only for a post written from nothing: a change request keeps the previous post's words (a picture
  // comment) or names its own lead (a words comment), so the variants rightly share a lead then. The facts that
  // count are those that share a key word with the topic: a fact about another product is no second angle.
  if (input.change === null && variants.length > 1) {
    const leads = new Set(variants.map((v) => v.factIds[0]).filter((id): id is string => id !== undefined))
    const topic = new Set(keyWords(input.slot.topic))
    const about = input.facts.filter((fact) => keyWords(fact.statement).some((w) => topic.has(w)))
    const possible = Math.min(variants.length, about.length > 0 ? about.length : input.facts.length)
    if (leads.size < possible)
      issues.push({
        path: 'variants',
        message: `lead facts: the variants lead with ${leads.size} different fact${leads.size === 1 ? '' : 's'}; ${possible} are needed`,
      })
  }
  const photos = new Map((input.photos ?? []).map((photo) => [photo.id, `${photo.subject} ${photo.alt}`]))
  const lead = input.change === null ? null : requestedLead(input.change.comment)
  variants.forEach((variant, i) => {
    // (ii) Every key word of the headline is in the caption, or in the subject or alt text of the photo it shows.
    // A word counts as said in another form of itself ("remover" and "removes"): see sameWord.
    const said = new Set(keyWords(`${variant.caption} ${photos.get(variant.photoId ?? '') ?? ''}`))
    const missing = keyWords(variant.visual.headline).filter(
      (w) => !said.has(w) && ![...said].some((x) => sameWord(w, x)),
    )
    if (missing.length > 0)
      issues.push({
        path: `variants.${i}.visual.headline`,
        message: 'headline: it has words the caption does not say',
      })
    // (iv) A claim keeps its condition word for word: a caption that speaks of a fact's warranty, guarantee or
    // certification (a word the fact itself uses) and cites that fact holds the fact's own condition clause. Facts
    // without such a clause, or without such a word, are never checked, so correct text cannot be refused.
    const caption = squash(variant.caption)
    for (const fact of input.facts) {
      if (!variant.factIds.includes(fact.id)) continue
      const condition = CONDITION.exec(fact.statement)?.[0]
      if (!condition) continue
      const claim = keyWords(fact.statement).filter((w) => CLAIM_WORDS.has(w))
      if (claim.length === 0 || !keyWords(variant.caption).some((w) => claim.includes(w))) continue
      if (!caption.includes(squash(condition)))
        issues.push({
          path: `variants.${i}.caption`,
          message: 'claim condition: the caption states a claim without its condition, word for word',
        })
    }
    // (iii) A lead the owner named is stated in the first sentence of each variant.
    if (lead !== null && !keyWords(firstSentence(variant.caption)).includes(lead))
      issues.push({
        path: `variants.${i}.caption`,
        message: 'named lead: the first sentence does not state what the owner asked to lead with',
      })
  })
  return issues
}

// ---- The Creative Director's review of the variants (creative_director.v1). ----

const score = z.int().min(1).max(5)
export const SCORE_KEYS = [
  'brandVoice',
  'clarity',
  'originality',
  'fitForPlatform',
  'callToAction',
  'visualQuality',
] as const

export const creativeDirectorInputSchema = z.strictObject({
  ...common,
  variants: z.array(variantSchema).min(2).max(3),
})
export type CreativeDirectorInput = z.infer<typeof creativeDirectorInputSchema>

// The order of the keys is the order the model writes them. A text field is never the last key of an object:
// with the model's constrained output, a text that is the last thing before a closing brace sometimes picks up a
// stray `}` (seen in the live evaluation: a note ending in `}` and a review array cut after the first review).
// So each review is index, note, scores, flags; and the reply is reviews, reason, winner.
export const creativeDirectorResultSchema = z.strictObject({
  reviews: z
    .array(
      z.strictObject({
        index: z.int().min(0).max(2),
        note: shown(300),
        scores: z.strictObject({
          brandVoice: score,
          clarity: score,
          originality: score,
          fitForPlatform: score,
          callToAction: score,
          visualQuality: score,
        }),
        unsupportedWording: z.boolean(),
        unsafe: z.boolean(),
        // True when the caption or the picture asks the reader for more than one thing.
        extraCallToAction: z.boolean(),
      }),
    )
    .min(2)
    .max(3),
  reason: shown(300),
  // The index of the best variant; null when none is good enough.
  winner: z.int().min(0).max(2).nullable(),
})
export type CreativeDirectorResult = z.infer<typeof creativeDirectorResultSchema>

// The model now and then ends a note or the reason with a stray closing brace or bracket, and adds a placeholder
// review beyond the variants (both seen in the live evaluation). The notes are text the owner reads, so the stray
// characters are removed; a review for an index that was not given, or one that repeats an index, is dropped, but
// only when every variant is already reviewed: a missing review is never invented, the reply stays unusable.
// Run before the result is parsed, by the job handler and by the evaluation.
const STRAY_END = /[}\]\s]+$/
export function tidyDirectorReply(value: unknown, variantCount: number): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  const v = value as Record<string, unknown>
  const tidy = (t: unknown): unknown => (typeof t === 'string' ? t.replace(STRAY_END, '') : t)
  let reviews = v.reviews
  if (Array.isArray(reviews)) {
    reviews = reviews.map((r: unknown) =>
      typeof r === 'object' && r !== null && !Array.isArray(r)
        ? { ...(r as Record<string, unknown>), note: tidy((r as Record<string, unknown>).note) }
        : r,
    )
    const list = reviews as unknown[]
    const indexOf = (r: unknown): unknown =>
      typeof r === 'object' && r !== null ? (r as Record<string, unknown>).index : undefined
    const complete = Array.from({ length: variantCount }, (_, i) => i).every((i) =>
      list.some((r) => indexOf(r) === i),
    )
    if (complete) {
      const seen = new Set<unknown>()
      reviews = list.filter((r) => {
        const index = indexOf(r)
        if (typeof index !== 'number' || index >= variantCount || seen.has(index)) return false
        seen.add(index)
        return true
      })
    }
  }
  return { ...v, reviews, reason: tidy(v.reason) }
}

// What the review gets wrong about its own shape: a review of a variant that is not there, a variant reviewed
// twice or not at all, a winner that is not a reviewed variant. These make the reply unusable.
export function creativeDirectorReviewIssues(
  result: CreativeDirectorResult,
  input: CreativeDirectorInput,
): Issue[] {
  const errors: Issue[] = []
  const seen = new Set<number>()
  result.reviews.forEach((review, i) => {
    if (review.index >= input.variants.length)
      errors.push({ path: `reviews.${i}.index`, message: 'there is no variant with this index' })
    else if (seen.has(review.index))
      errors.push({ path: `reviews.${i}.index`, message: 'this variant is reviewed twice' })
    seen.add(review.index)
  })
  input.variants.forEach((_, index) => {
    if (!seen.has(index)) errors.push({ path: 'reviews', message: `variant ${index} has no review` })
  })
  const winner = result.winner
  if (winner !== null && (winner >= input.variants.length || !seen.has(winner)))
    errors.push({ path: 'winner', message: 'the winner is not a reviewed variant' })
  return errors
}

// Why a reviewed variant may not win: a flag raised, or a score under the pass mark. Empty when it may.
export function winnerProblems(review: CreativeDirectorResult['reviews'][number]): Issue[] {
  const errors: Issue[] = []
  if (review.unsupportedWording)
    errors.push({ path: 'winner', message: 'the winner has wording its facts do not support' })
  if (review.unsafe) errors.push({ path: 'winner', message: 'the winner is flagged unsafe' })
  if (review.extraCallToAction)
    errors.push({ path: 'winner', message: 'the winner asks for more than one thing' })
  for (const key of SCORE_KEYS)
    if (review.scores[key] < PASS_MARK)
      errors.push({ path: `winner.scores.${key}`, message: `the winner scores under ${PASS_MARK}` })
  return errors
}

// Everything wrong with the review, a winner that may not win included. The core reads such a winner as "no
// winner" and has the post written again; the evaluation grades with this stricter check.
export function creativeDirectorAgainstInput(
  result: CreativeDirectorResult,
  input: CreativeDirectorInput,
): Issue[] {
  const errors = creativeDirectorReviewIssues(result, input)
  const review = result.reviews.find((r) => r.index === result.winner)
  if (review !== undefined) errors.push(...winnerProblems(review))
  return errors
}

// ---- The variant as the content version the owner approves. ----

export type VisualAssetRef = {
  assetId: string
  // The hex of the file's SHA-256 (no prefix), as a fact's hash is kept.
  sha256: string
  byteLength: number
  mediaType: string
}

// Pure: the same variant gives the same payload. Ruling: no `targets` (it needs a connection, from M15); the
// channel is named in the title.
export function socialPostPayload(
  variant: PostVariant,
  ctx: {
    brandId: string
    contentItemId: string
    channel: string
    brandName: string
    facts: { id: string; statement: string; factHash: string }[]
    visualAssetRef: VisualAssetRef | null
    // The owner's own description of the photo, used as the picture's alt text in place of the headline.
    visualAlt?: string | null
  },
): ContentPayload {
  const facts = new Map(ctx.facts.map((fact) => [fact.id, fact]))
  const cited = variant.factIds.map((id) => {
    const fact = facts.get(id)
    if (fact === undefined) throw new Error(`fact ${id} is not in the context`)
    return fact
  })
  const asset = ctx.visualAssetRef
  const alt =
    ctx.visualAlt && ctx.visualAlt.trim() !== ''
      ? ctx.visualAlt.trim()
      : [variant.visual.headline, variant.visual.subline].filter((part) => part !== null).join('. ')
  return {
    schema: PAYLOAD_SCHEMA,
    brand_id: ctx.brandId,
    content_item_id: ctx.contentItemId,
    kind: 'social_post',
    language: 'en',
    title: `${ctx.channel} post: ${variant.visual.headline}`,
    body: [{ type: 'paragraph', text: variant.caption }],
    caption: variant.caption,
    ...(variant.hashtags.length === 0 ? {} : { hashtags: variant.hashtags }),
    call_to_action: variant.callToAction,
    ...(asset === null
      ? {}
      : {
          assets: [
            {
              asset_id: asset.assetId,
              sha256: 'sha256:' + asset.sha256,
              byte_length: asset.byteLength,
              media_type: asset.mediaType,
              role: 'visual',
              alt,
            },
          ],
        }),
    fact_refs: cited.map((fact) => ({ fact_id: fact.id, text_hash: 'sha256:' + fact.factHash })),
  }
}

type PostColoursLike = { background: string; text: string; accent: string }

// What a social post's version keeps beside its payload (the core writes it; the dashboard reads it leniently).
export type PostProvenance = {
  source: 'copywriter'
  alternatives: {
    variant: PostVariant
    scores: Record<(typeof SCORE_KEYS)[number], number>
    unsupportedWording: boolean
    unsafe: boolean
    extraCallToAction: boolean
    note: string
    visual_svg?: string
  }[]
  scores?: Record<(typeof SCORE_KEYS)[number], number>
  facts: { id: string; statement: string; sources?: string[] }[]
  reason?: string
  visual_svg?: string
  visual?: {
    headline: string
    subline: string | null
    colours: 'brand' | 'default'
    // The colours drawn, kept so a new picture of the same post (a replaced photo) uses the same ones.
    palette?: PostColoursLike
    photo: boolean
    // The library photo the picture is made on, and how it was chosen: by the writer or by the product it shows.
    photoId?: string
    photoHow?: 'model' | 'subject' | 'owner'
    photoSubject?: string
    aspect?: 'square' | 'portrait'
    // Plain words shown to the approver when the post has no photo of its product.
    photoWarning?: string
    // The picture options of the platform's own templates in force (fixed lists); absent means brand and band.
    background?: PostBackground
    layout?: PostLayout
    // A finished picture was kept although the owner's comment was about the picture: what the comment asked for,
    // so "Make this post with the platform's own picture instead" can apply it.
    finishedKept?: boolean
    asked?: VisualChange
  }
  edited?: { fromVersionId: string; at: string; what?: 'photo' }
  undoneFrom?: string
}
