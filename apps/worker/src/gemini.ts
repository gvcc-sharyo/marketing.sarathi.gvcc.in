import { ModelRefusedError, type ModelClient, type ModelReply, type ModelRequest } from './model.ts'

// Google Gemini through its generateContent REST API, with Google Search grounding. It is the website report's
// second engine: the same questions as Claude, kept apart from Claude's answers. Like the Anthropic adapter it makes
// one request per call and never retries, so one model call row stands for one provider request.
export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta'
export const DEFAULT_GEMINI_TIMEOUT_MS = 240_000

export interface GeminiOptions {
  timeoutMs?: number
  // Tests inject a fake fetch; nothing in a test reaches Google.
  fetcher?: typeof fetch
}

// A 200 reply that is not the shape Google documents. The request may have been charged, so this is not a refusal:
// the call stays started and is reconciled, as a lost Claude reply is.
export class GeminiReplyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GeminiReplyError'
  }
}

// The request ran past its time and was cut. Not a refusal either: Google may have answered and charged it.
export class GeminiTimeoutError extends Error {
  constructor() {
    super('The Gemini request timed out.')
    this.name = 'GeminiTimeoutError'
  }
}

// Google's grounding links are redirects through its own host; the site they lead to is in the chunk's title.
const REDIRECT_HOST = 'vertexaisearch.cloud.google.com'
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i

interface GeminiPart {
  text?: unknown
  thought?: unknown
}
interface GeminiChunk {
  web?: { uri?: unknown; title?: unknown; domain?: unknown }
}
interface GeminiResponse {
  responseId?: unknown
  candidates?: {
    content?: { parts?: GeminiPart[] }
    finishReason?: unknown
    groundingMetadata?: {
      webSearchQueries?: unknown
      groundingChunks?: GeminiChunk[]
      groundingSupports?: { groundingChunkIndices?: unknown }[]
    }
  }[]
  promptFeedback?: { blockReason?: unknown }
  usageMetadata?: Record<string, unknown>
}

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0

// Google's finish reasons in the port's words: STOP is a finished turn; a blocked answer is a refusal.
function stopReasonOf(reason: unknown): string | null {
  if (typeof reason !== 'string' || reason === '') return null
  if (reason === 'STOP') return 'end_turn'
  if (reason === 'MAX_TOKENS') return 'max_tokens'
  if (['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'].includes(reason))
    return 'refusal'
  return reason.toLowerCase()
}

// The address a grounding source stands for: the site's domain when Google gives it (in `domain`, or as the title,
// which is the domain in Google's own examples), else the link itself unless it is Google's redirect.
function sourceOf(chunk: GeminiChunk): string | null {
  const web = chunk.web
  if (!web) return null
  for (const name of [web.domain, web.title]) {
    if (typeof name === 'string' && DOMAIN.test(name.trim())) return `https://${name.trim().toLowerCase()}/`
  }
  if (typeof web.uri !== 'string') return null
  try {
    const url = new URL(web.uri)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (url.hostname === REDIRECT_HOST || url.hostname.endsWith(`.${REDIRECT_HOST}`)) return null
    return url.toString()
  } catch {
    return null
  }
}

// Reads one generateContent reply into the port's shape. The content is one text block whose citations are the
// grounding sources the answer rests on (the chunks its supports point to, or every chunk when there are no
// supports), in the same shape as a Claude answer's, so the report reads both the same way; and one block with the
// search queries. Google bills each distinct non-empty query the model ran: their number is the searches count.
// The reply does not carry Google's billed count, which can be higher, so this is the best count there is.
export function parseGeminiReply(json: unknown): ModelReply {
  if (json === null || typeof json !== 'object')
    throw new GeminiReplyError('The Gemini reply was not an object.')
  const reply = json as GeminiResponse
  const usage = reply.usageMetadata ?? {}
  const counted = {
    inputTokens: count(usage['promptTokenCount']) + count(usage['toolUsePromptTokenCount']),
    // Thinking tokens are billed as output.
    outputTokens: count(usage['candidatesTokenCount']) + count(usage['thoughtsTokenCount']),
    // Cached tokens are inside the prompt count and are charged here at the full input price: over, never under.
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    serverToolFetches: 0,
  }
  const messageId =
    typeof reply.responseId === 'string' && reply.responseId !== ''
      ? reply.responseId.slice(0, 200)
      : 'gemini-no-response-id'
  const candidate = Array.isArray(reply.candidates) ? reply.candidates[0] : undefined
  if (!candidate) {
    // A question Google would not answer at all comes back with no candidate and the reason it was blocked.
    if (reply.promptFeedback && typeof reply.promptFeedback.blockReason === 'string') {
      return {
        text: '',
        content: [],
        messageId,
        requestId: null,
        stopReason: 'refusal',
        usage: { ...counted, serverToolSearches: 0 },
      }
    }
    throw new GeminiReplyError('The Gemini reply had no answer.')
  }
  const parts = candidate.content?.parts
  if (parts !== undefined && !Array.isArray(parts))
    throw new GeminiReplyError('The Gemini reply had no readable parts.')
  const text = (parts ?? [])
    .filter((p) => p && p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('')

  const grounding = candidate.groundingMetadata
  const chunks = Array.isArray(grounding?.groundingChunks) ? grounding.groundingChunks : []
  const supports = Array.isArray(grounding?.groundingSupports) ? grounding.groundingSupports : []
  const pointed = supports.flatMap((s) =>
    Array.isArray(s?.groundingChunkIndices)
      ? (s.groundingChunkIndices as unknown[]).filter((i): i is number => Number.isInteger(i))
      : [],
  )
  const used = supports.length > 0 ? [...new Set(pointed)].sort((a, b) => a - b) : chunks.map((_, i) => i)
  const sources: string[] = []
  for (const index of used) {
    const chunk = chunks[index]
    const source = chunk ? sourceOf(chunk) : null
    if (source && !sources.includes(source)) sources.push(source)
  }
  const queries = Array.isArray(grounding?.webSearchQueries)
    ? [
        ...new Set(
          (grounding.webSearchQueries as unknown[])
            .filter((q): q is string => typeof q === 'string')
            .map((q) => q.trim())
            .filter((q) => q !== ''),
        ),
      ]
    : []
  return {
    text,
    content: [
      { type: 'text', text, citations: sources.map((url) => ({ type: 'gemini_grounding', url })) },
      { type: 'gemini_search', queries },
    ],
    messageId,
    requestId: null,
    stopReason: stopReasonOf(candidate.finishReason),
    usage: { ...counted, serverToolSearches: queries.length },
  }
}

// What Google says went wrong, in a line (its error body is {"error": {"code", "message", "status"}}).
async function errorLine(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: unknown; status?: unknown } }
    const message = typeof body.error?.message === 'string' ? body.error.message : ''
    const status = typeof body.error?.status === 'string' ? body.error.status : ''
    return [status, message].filter(Boolean).join(': ').slice(0, 300)
  } catch {
    return ''
  }
}

export function geminiModel(apiKey: string, options: GeminiOptions = {}): ModelClient {
  const fetcher = options.fetcher ?? fetch
  const defaultTimeout = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS
  return {
    async send(request: ModelRequest): Promise<ModelReply> {
      // Only what the report's probe sends: plain text turns and Google Search. Anything else is refused before
      // anything is sent, so the call is marked failed and not left to reconcile.
      if (!/^gemini-[a-z0-9.-]{1,60}$/.test(request.model))
        throw new ModelRefusedError(400, 'Not a Gemini model name.')
      if (request.outputSchema) throw new ModelRefusedError(400, 'The Gemini adapter sends no output schema.')
      if (request.tools?.some((t) => t.type !== 'google_search'))
        throw new ModelRefusedError(400, 'The Gemini adapter runs Google Search only.')
      const contents = []
      for (const m of request.messages) {
        if (typeof m.content !== 'string')
          throw new ModelRefusedError(400, 'The Gemini adapter sends text turns only.')
        contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })
      }
      // Effort is not sent: the model's own default thinking level applies (minimal for the Flash-Lite models).
      const body = {
        contents,
        ...(request.system ? { systemInstruction: { parts: [{ text: request.system }] } } : {}),
        ...(request.tools && request.tools.length > 0 ? { tools: [{ google_search: {} }] } : {}),
        generationConfig: { maxOutputTokens: request.maxTokens },
      }
      const controller = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, request.timeoutMs ?? defaultTimeout)
      let response: Response
      let json: unknown
      try {
        // The key goes in a header, never in the address, so it is not in any log of addresses.
        response = await fetcher(`${GEMINI_API_BASE}/models/${request.model}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify(body),
          signal: controller.signal,
        })
        if (!response.ok) {
          const line = await errorLine(response)
          throw new ModelRefusedError(
            response.status,
            `Gemini answered ${response.status}${line ? ` (${line})` : ''}.`,
          )
        }
        try {
          json = await response.json()
        } catch {
          throw new GeminiReplyError('The Gemini reply was not JSON.')
        }
      } catch (error) {
        if (timedOut) throw new GeminiTimeoutError()
        throw error
      } finally {
        clearTimeout(timer)
      }
      return parseGeminiReply(json)
    },
  }
}

// One client for every model: a model named gemini-... goes to Gemini, any other to Claude. With no Gemini key a
// Gemini request is refused before anything is sent (the report checks for the key first and does not ask).
export function routedModel(claude: ModelClient, gemini: ModelClient | null): ModelClient {
  return {
    send(request) {
      if (!request.model.startsWith('gemini-')) return claude.send(request)
      if (!gemini)
        return Promise.reject(new ModelRefusedError(401, 'Gemini is not set up: GEMINI_API_KEY is not set.'))
      return gemini.send(request)
    },
  }
}
