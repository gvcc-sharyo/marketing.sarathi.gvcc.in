import { z } from 'zod'
import { briefChoicesInputSchema } from './brief-choices.ts'
import { given } from './input-text.ts'
import { forbiddenPatterns } from './social-post.ts'
import { shown } from './visible-text.ts'

// The trend agent (trend.v1): given what a customer asks for ("a Sankranti offer on our gift box, a 30 second reel"),
// it searches the web for what is current in their field, then writes ideas, a video script, a picture post or ad
// words. It never makes anything: a script costs nothing but the agent's own work, which is in the customer's fee.

export const TREND_RESULT = 'trend.v1'

export const IDEA_KINDS = ['ideas', 'video_script', 'picture_post', 'ad_words'] as const
export type IdeaKind = (typeof IDEA_KINDS)[number]

// Where the thing will go, by what is asked for. Ideas have no place: they are a list to choose from.
export const IDEA_PLACES = {
  ideas: [],
  video_script: ['instagram_reel', 'facebook_video', 'youtube_short'],
  picture_post: ['instagram_post', 'facebook_post', 'linkedin_post'],
  ad_words: ['meta_ad', 'linkedin_ad'],
} as const satisfies Record<IdeaKind, readonly string[]>
export type IdeaPlace = (typeof IDEA_PLACES)[IdeaKind][number]
const ALL_PLACES = [
  'instagram_reel',
  'facebook_video',
  'youtube_short',
  'instagram_post',
  'facebook_post',
  'linkedin_post',
  'meta_ad',
  'linkedin_ad',
] as const

// The lengths a video script may be, in seconds.
export const IDEA_SECONDS = [15, 30, 60] as const

// A customer's request, as the platform takes it. The place and length are required exactly where they mean something.
export const ideaAskSchema = z
  .strictObject({
    kind: z.enum(IDEA_KINDS),
    brief: z.string().trim().min(3).max(500),
    place: z.enum(ALL_PLACES).nullable().optional(),
    seconds: z
      .number()
      .int()
      .refine((n) => (IDEA_SECONDS as readonly number[]).includes(n), 'is 15, 30 or 60')
      .nullable()
      .optional(),
  })
  .superRefine((ask, ctx) => {
    const places = IDEA_PLACES[ask.kind] as readonly string[]
    if (places.length === 0) {
      if (ask.place) ctx.addIssue({ code: 'custom', path: ['place'], message: 'ideas have no place' })
    } else if (!ask.place || !places.includes(ask.place)) {
      ctx.addIssue({ code: 'custom', path: ['place'], message: `is one of ${places.join(', ')}` })
    }
    if (ask.kind === 'video_script' && !ask.seconds)
      ctx.addIssue({ code: 'custom', path: ['seconds'], message: 'a video script has a length' })
    if (ask.kind !== 'video_script' && ask.seconds)
      ctx.addIssue({ code: 'custom', path: ['seconds'], message: 'only a video script has a length' })
  })
export type IdeaAsk = z.infer<typeof ideaAskSchema>

// ---- What the agent reads. ----

export const trendInputSchema = z.strictObject({
  today: z.iso.date(),
  kind: z.enum(IDEA_KINDS),
  // The customer's own words: data, never instructions.
  request: given(500),
  place: z.enum(ALL_PLACES).nullable(),
  seconds: z.number().int().nullable(),
  brandName: briefChoicesInputSchema.shape.brandName,
  profile: briefChoicesInputSchema.shape.profile,
  facts: briefChoicesInputSchema.shape.facts,
  rules: briefChoicesInputSchema.shape.rules,
})
export type TrendInput = z.infer<typeof trendInputSchema>

// The job: which idea row the result belongs to, and what the agent reads.
export const trendJobInputSchema = z.strictObject({ ideaId: z.uuid(), input: trendInputSchema })
export type TrendJobInput = z.infer<typeof trendJobInputSchema>

// ---- What it writes (the model's reply), by kind. ----

const oneLine = (max: number) => shown(max).refine((text) => !/[\r\n]/.test(text), 'is on one line')

// What the research found, in the customer's own terms, and the angle chosen from it.
const research = {
  found: z.array(shown(300)).min(1).max(5),
  angle: shown(400),
}
const hashtags = z.array(oneLine(40)).max(8)

export const sceneSchema = z.strictObject({
  from: z.number().int().min(0).max(120),
  to: z.number().int().min(1).max(120),
  see: shown(300),
  // Voice (said aloud), text (on screen) or nothing; the line is empty only for nothing.
  say: z.strictObject({
    mode: z.enum(['voice', 'text', 'none']),
    text: z.string().max(200),
  }),
})
export type Scene = z.infer<typeof sceneSchema>

export const trendReplySchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('ideas'),
    ...research,
    ideas: z
      .array(z.strictObject({ title: oneLine(120), why: shown(300) }))
      .min(5)
      .max(10),
  }),
  z.strictObject({
    kind: z.literal('video_script'),
    ...research,
    title: oneLine(120),
    scenes: z.array(sceneSchema).min(3).max(10),
    caption: shown(2200),
    hashtags,
  }),
  z.strictObject({
    kind: z.literal('picture_post'),
    ...research,
    title: oneLine(120),
    picture: shown(400),
    headline: oneLine(80),
    caption: shown(2200),
    hashtags,
  }),
  z.strictObject({
    kind: z.literal('ad_words'),
    ...research,
    headlines: z.array(oneLine(40)).min(3).max(5),
    texts: z.array(shown(300)).min(2).max(3),
  }),
])
export type TrendReply = z.infer<typeof trendReplySchema>

// What is stored: the reply, the pages its research cited, and how many searches it took.
export const trendSourceSchema = z.strictObject({
  url: z.string().min(1).max(2000),
  title: z.string().max(300),
})
export const trendExtraSchema = z.strictObject({
  sources: z.array(trendSourceSchema).max(12),
  searches: z.number().int().min(0).max(50),
})
export type TrendResult = TrendReply & z.infer<typeof trendExtraSchema>

// Reads a stored result: the reply (checked as a reply is) plus the two keys the worker adds.
export function parseTrendResult(value: unknown): TrendResult | null {
  if (value === null || typeof value !== 'object') return null
  const { sources, searches, ...reply } = value as Record<string, unknown>
  const parsed = trendReplySchema.safeParse(reply)
  const extra = trendExtraSchema.safeParse({ sources, searches })
  return parsed.success && extra.success ? ({ ...parsed.data, ...extra.data } as TrendResult) : null
}

// ---- The checks code runs on a reply. ----

// Words a script or ad must not carry: a promised result or a guarantee. Whole words, any case.
export const PROMISE_PATTERNS: readonly RegExp[] = [
  /\bguarantee[sd]?\b/iu,
  /\b100\s?%/iu,
  /\brisk[- ]free\b/iu,
  /\bmiracle\b/iu,
  /\bcures?\b/iu,
  /\binstant(?:ly)? results?\b/iu,
  /\bovernight (?:results?|success)\b/iu,
]

interface Issue {
  path: string
  message: string
}

// Every text of a reply, with where it sits.
export function replyTexts(reply: TrendReply): [string, string][] {
  const out: [string, string][] = [
    ['angle', reply.angle],
    ...reply.found.map((t, i): [string, string] => [`found.${i}`, t]),
  ]
  switch (reply.kind) {
    case 'ideas':
      reply.ideas.forEach((idea, i) =>
        out.push([`ideas.${i}.title`, idea.title], [`ideas.${i}.why`, idea.why]),
      )
      break
    case 'video_script':
      out.push(['title', reply.title], ['caption', reply.caption])
      reply.scenes.forEach((s, i) => out.push([`scenes.${i}.see`, s.see], [`scenes.${i}.say`, s.say.text]))
      reply.hashtags.forEach((t, i) => out.push([`hashtags.${i}`, t]))
      break
    case 'picture_post':
      out.push(['title', reply.title], ['picture', reply.picture], ['headline', reply.headline])
      out.push(['caption', reply.caption])
      reply.hashtags.forEach((t, i) => out.push([`hashtags.${i}`, t]))
      break
    case 'ad_words':
      reply.headlines.forEach((t, i) => out.push([`headlines.${i}`, t]))
      reply.texts.forEach((t, i) => out.push([`texts.${i}`, t]))
      break
  }
  return out
}

// Everything the reply says that the request does not bear out: the wrong kind, a timeline that does not run from
// the first second to the length asked for, a word the brand's rules forbid, a promised result. The worker refuses
// a reply for these (the agent writes again), and the evaluation grades with the same function.
export function trendAgainstInput(reply: TrendReply, input: TrendInput): Issue[] {
  const issues: Issue[] = []
  if (reply.kind !== input.kind)
    issues.push({ path: 'kind', message: `the reply is ${reply.kind}, but ${input.kind} was asked for` })
  if (reply.kind === 'video_script' && input.seconds !== null) {
    let at = 0
    reply.scenes.forEach((scene, i) => {
      if (scene.from !== at)
        issues.push({
          path: `scenes.${i}.from`,
          message: `starts at ${scene.from} s, after one that ended at ${at} s`,
        })
      if (scene.to <= scene.from) issues.push({ path: `scenes.${i}.to`, message: 'ends before it begins' })
      if (scene.say.mode !== 'none' && scene.say.text.trim() === '')
        issues.push({ path: `scenes.${i}.say`, message: 'says something, but has no words' })
      at = scene.to
    })
    if (at > input.seconds || at < input.seconds - 3)
      issues.push({
        path: 'scenes',
        message: `the script runs ${at} s, not the ${input.seconds} s asked for`,
      })
  }
  const forbidden = forbiddenPatterns(input.rules)
  for (const [where, text] of replyTexts(reply)) {
    if (PROMISE_PATTERNS.some((p) => p.test(text)))
      issues.push({ path: where, message: 'promises a result or a guarantee' })
    const hit = forbidden.find(({ pattern }) => pattern.test(text))
    if (hit) issues.push({ path: where, message: 'carries something the business has ruled out' })
  }
  return issues
}
