import { z } from 'zod'
import { askSchema } from './agent-question.ts'
import { planSlotSchema } from './content-plan.ts'
import { briefChoicesInputSchema } from './brief-choices.ts'
import { type ContentPayload, PAYLOAD_SCHEMA } from './content-payload.ts'
import { given } from './input-text.ts'
import { shown } from './visible-text.ts'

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

const variantSchema = z.strictObject({
  caption: shown(CAPTION_MAX),
  hashtags: z.array(shown(40)).max(8),
  callToAction: shown(120),
  factIds: z
    .array(z.uuid())
    .min(1)
    .max(6)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'a fact is cited once' }),
  visual: z.strictObject({ headline: shown(80), subline: shown(120).nullable() }),
})
export type PostVariant = z.infer<typeof variantSchema>

export const copywriterInputSchema = z.strictObject({
  ...common,
  profile: briefChoicesInputSchema.shape.profile,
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

// What the variants say that their input does not bear out.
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

export const creativeDirectorResultSchema = z.strictObject({
  reviews: z
    .array(
      z.strictObject({
        index: z.int().min(0).max(2),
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
        note: shown(300),
      }),
    )
    .min(2)
    .max(3),
  // The index of the best variant; null when none is good enough.
  winner: z.int().min(0).max(2).nullable(),
  reason: shown(300),
})
export type CreativeDirectorResult = z.infer<typeof creativeDirectorResultSchema>

export function creativeDirectorAgainstInput(
  result: CreativeDirectorResult,
  input: CreativeDirectorInput,
): { path: string; message: string }[] {
  const errors: { path: string; message: string }[] = []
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
  if (winner !== null) {
    const review = result.reviews.find((r) => r.index === winner)
    if (winner >= input.variants.length || review === undefined)
      errors.push({ path: 'winner', message: 'the winner is not a reviewed variant' })
    else {
      if (review.unsupportedWording)
        errors.push({ path: 'winner', message: 'the winner has wording its facts do not support' })
      if (review.unsafe) errors.push({ path: 'winner', message: 'the winner is flagged unsafe' })
      for (const key of SCORE_KEYS)
        if (review.scores[key] < PASS_MARK)
          errors.push({ path: `winner.scores.${key}`, message: `the winner scores under ${PASS_MARK}` })
    }
  }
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
  },
): ContentPayload {
  const facts = new Map(ctx.facts.map((fact) => [fact.id, fact]))
  const cited = variant.factIds.map((id) => {
    const fact = facts.get(id)
    if (fact === undefined) throw new Error(`fact ${id} is not in the context`)
    return fact
  })
  const asset = ctx.visualAssetRef
  const alt = [variant.visual.headline, variant.visual.subline].filter((part) => part !== null).join('. ')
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
