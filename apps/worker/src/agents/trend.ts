import { fileURLToPath } from 'node:url'
import {
  TREND_RESULT,
  loadAgentDefinition,
  trendAgainstInput,
  trendJobInputSchema,
  trendReplySchema,
  wrapData,
  type LoadedAgent,
  type TrendInput,
  type TrendReply,
  type TrendResult,
} from '@mkt/shared'
import { extractJsonObject } from '../json-reply.ts'
import { modelTurns } from '../model-turns.ts'
import type { ModelRequest, ModelTool } from '../model.ts'
import type { JobHandler } from '../runner.ts'

export const TREND_DIR = fileURLToPath(new URL('../../../../agents/trend/', import.meta.url))
const agent = loadAgentDefinition(TREND_DIR)

const NAMES: Record<string, string> = {
  instagram_reel: 'an Instagram reel',
  facebook_video: 'a Facebook video',
  youtube_short: 'a YouTube short',
  instagram_post: 'an Instagram post',
  facebook_post: 'a Facebook post',
  linkedin_post: 'a LinkedIn post',
  meta_ad: 'a Meta (Instagram and Facebook) ad',
  linkedin_ad: 'a LinkedIn ad',
}
const KIND_LINE: Record<TrendInput['kind'], string> = {
  ideas: 'Write post ideas.',
  video_script: 'Write a video script.',
  picture_post: 'Write a picture post.',
  ad_words: 'Write ad words.',
}

const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ')

// The one place the request is built: the job handler sends it and the evaluation sends the same one. The
// customer's own words and everything the business gave are wrapped as data; the instructions never carry them.
export function buildTrendRequest(
  def: LoadedAgent,
  input: TrendInput,
  problems: string[] = [],
): ModelRequest {
  const business = [
    `Business: ${oneLine(input.brandName)}`,
    ...input.profile.filter((p) => p.status !== 'unknown').map((p) => `${p.key}: ${oneLine(p.value)}`),
  ].join('\n')
  const facts = input.facts.map((f, i) => `${i + 1}. ${oneLine(f.statement)}`).join('\n')
  const rules = input.rules.map((r) => `${r.kind}: ${oneLine(r.text)}`).join('\n')
  const ask = [
    `Today is ${input.today}.`,
    `kind: ${input.kind}. ${KIND_LINE[input.kind]}`,
    input.place ? `It will go on ${NAMES[input.place] ?? input.place}.` : null,
    input.seconds ? `Length: ${input.seconds} seconds.` : null,
  ]
    .filter((line) => line !== null)
    .join('\n')
  const again =
    problems.length === 0
      ? ''
      : `\n\nYour earlier reply was refused for these reasons. Write the whole reply again and fix them:\n${problems
          .map((p) => `- ${p}`)
          .join('\n')}`
  const tools: ModelTool[] = (def.definition.tools ?? []).map((t) => ({ type: t.type, maxUses: t.maxUses }))
  return {
    model: def.definition.model,
    system: def.system,
    maxTokens: def.definition.maxTokens,
    effort: def.definition.effort,
    tools,
    messages: [
      {
        role: 'user',
        content: [
          ask,
          wrapData('request', input.request),
          wrapData('business', business),
          wrapData('facts', facts),
          rules === '' ? '' : wrapData('rules', rules),
        ]
          .filter((part) => part !== '')
          .join('\n\n')
          .concat(again),
      },
    ],
  }
}

export class TrendReplyInvalid extends Error {
  // Paths and rules only: never the model's own words (they sit over untrusted pages).
  readonly problems: string[]
  constructor(problems: string[]) {
    super('The trend reply was not a valid result.')
    this.name = 'TrendReplyInvalid'
    this.problems = problems
  }
}

// The reply text as a checked reply: JSON found in the text, the strict schema, then the checks against the input.
export function readTrendReply(text: string, input: TrendInput): TrendReply {
  let found: Record<string, unknown>
  try {
    found = extractJsonObject(text)
  } catch {
    throw new TrendReplyInvalid(['The reply holds no JSON object.'])
  }
  const parsed = trendReplySchema.safeParse(found)
  if (!parsed.success) {
    throw new TrendReplyInvalid(
      parsed.error.issues.slice(0, 10).map((i) => `${i.path.map(String).join('.') || 'reply'}: ${i.message}`),
    )
  }
  const issues = trendAgainstInput(parsed.data, input)
  if (issues.length > 0)
    throw new TrendReplyInvalid(issues.slice(0, 10).map((i) => `${i.path}: ${i.message}`))
  return parsed.data
}

// The pages the answer rests on: the web-search citations on its text blocks, once each, as address and title.
export function citedSources(content: unknown[]): { url: string; title: string }[] {
  const out: { url: string; title: string }[] = []
  for (const entry of content) {
    if (entry === null || typeof entry !== 'object') continue
    const block = entry as { type?: unknown; citations?: unknown }
    if (block.type !== 'text' || !Array.isArray(block.citations)) continue
    for (const c of block.citations as unknown[]) {
      if (c === null || typeof c !== 'object') continue
      const { url, title } = c as { url?: unknown; title?: unknown }
      if (typeof url !== 'string' || url === '' || url.length > 2000 || out.some((o) => o.url === url))
        continue
      out.push({ url, title: typeof title === 'string' ? title.slice(0, 300) : '' })
      if (out.length === 12) return out
    }
  }
  return out
}

const CAPS = {
  searches: agent.definition.caps?.searchesPerJob ?? 5,
  fetches: 0,
  runSearchCap: agent.definition.caps?.searchesPerBrandStep ?? 5,
}
const ATTEMPTS = 2

// One job writes one thing. A reply that is refused (not the shape, a timeline that does not fit, a promised
// result) is asked for again once, with the reasons, before the job gives up.
export const trendHandler: JobHandler = async (ctx) => {
  const job = trendJobInputSchema.parse(ctx.input)
  let problems: string[] = []
  let searches = 0
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    await ctx.checkStop()
    const turn = await modelTurns(
      ctx,
      `trend-a${attempt}`,
      buildTrendRequest(agent, job.input, problems),
      CAPS,
    )
    searches += turn.searches
    try {
      const reply = readTrendReply(turn.text, job.input)
      const result: TrendResult = { ...reply, sources: citedSources(turn.content), searches }
      return { type: TREND_RESULT, result }
    } catch (error) {
      if (!(error instanceof TrendReplyInvalid)) throw error
      problems = error.problems
    }
  }
  throw new TrendReplyInvalid(problems)
}

export { agent as trendAgent }
