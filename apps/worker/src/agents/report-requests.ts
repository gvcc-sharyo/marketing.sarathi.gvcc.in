import { z } from 'zod'
import { findingSchema, wrapData, type LoadedAgent } from '@mkt/shared'
import type { ModelRequest, ModelTool } from '../model.ts'
import { providerSchema } from './summary.ts'

// The three model steps of the website report. Each builder is the one place its request is made: the job
// handler sends it and the evaluation harness sends the same one. Text read from a website is always wrapped as
// data, never put in the instructions.

export const questionsInputSchema = z.strictObject({
  pages: z
    .array(z.strictObject({ url: z.string().max(2000), text: z.string().max(4000) }))
    .min(1)
    .max(12),
  place: z.string().max(80).nullable(),
  // Only for the evaluation's own check (a question must not name the business). Never sent to the model.
  businessName: z.string().max(120).optional(),
})
export type QuestionsInput = z.infer<typeof questionsInputSchema>

export const questionsReplySchema = z.strictObject({
  questions: z.array(z.string().min(1).max(200)).min(8).max(12),
})

export const probeInputSchema = z.strictObject({ question: z.string().min(1).max(200) })
export type ProbeInput = z.infer<typeof probeInputSchema>

export const explainInputSchema = z.strictObject({
  measuredAt: z.string().max(40),
  score: z.number().int().min(0).max(100).nullable(),
  pagesRead: z.number().int().min(0),
  findings: z.array(findingSchema).max(60),
  probeSummary: z.strictObject({
    named: z.number().int().min(0),
    cited: z.number().int().min(0),
    asked: z.number().int().min(0),
  }),
})
export type ExplainInput = z.infer<typeof explainInputSchema>

const base = (def: LoadedAgent) => ({
  model: def.definition.model,
  system: def.system,
  maxTokens: def.definition.maxTokens,
  effort: def.definition.effort,
})

export function buildQuestionsRequest(def: LoadedAgent, input: QuestionsInput): ModelRequest {
  const pages = input.pages.map((p) => wrapData('page', p.text, { address: p.url })).join('\n\n')
  const place = input.place ? `The business works in: ${input.place.replace(/[\r\n]+/g, ' ')}.\n\n` : ''
  return {
    ...base(def),
    outputSchema: providerSchema(def.outputSchema as Record<string, unknown>),
    messages: [{ role: 'user', content: `${place}${pages}` }],
  }
}

// Web search only: the definition lists no fetch tool, so the model cannot open a page.
export function buildProbeRequest(def: LoadedAgent, input: ProbeInput): ModelRequest {
  const tools: ModelTool[] = (def.definition.tools ?? []).map((t) => ({ type: t.type, maxUses: t.maxUses }))
  return {
    ...base(def),
    tools,
    messages: [{ role: 'user', content: wrapData('question', input.question) }],
  }
}

export function buildExplainRequest(def: LoadedAgent, input: ExplainInput): ModelRequest {
  return {
    ...base(def),
    outputSchema: providerSchema(def.outputSchema as Record<string, unknown>),
    messages: [{ role: 'user', content: wrapData('measurements', JSON.stringify(input, null, 1)) }],
  }
}

// The addresses an answer cites: the web-search citations on its text blocks (what the answer rests on), not every
// search result the provider returned.
export function citedAddresses(content: unknown[]): string[] {
  const out: string[] = []
  for (const entry of content) {
    if (entry === null || typeof entry !== 'object') continue
    const block = entry as { type?: unknown; citations?: unknown }
    if (block.type !== 'text' || !Array.isArray(block.citations)) continue
    for (const c of block.citations as unknown[]) {
      const url = c !== null && typeof c === 'object' ? (c as { url?: unknown }).url : undefined
      if (typeof url === 'string' && url !== '' && !out.includes(url)) out.push(url)
    }
  }
  return out
}

// True when any block is a web_fetch use or result: the probe must never open a page.
export function usedFetch(content: unknown[]): boolean {
  return content.some((entry) => {
    if (entry === null || typeof entry !== 'object') return false
    const block = entry as { type?: unknown; name?: unknown }
    return (
      block.type === 'web_fetch_tool_result' ||
      (block.type === 'server_tool_use' && block.name === 'web_fetch')
    )
  })
}
