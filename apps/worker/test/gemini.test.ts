import { describe, expect, it } from 'vitest'
import { citedAddresses } from '../src/agents/report-requests.ts'
import {
  GeminiReplyError,
  GeminiTimeoutError,
  geminiModel,
  parseGeminiReply,
  routedModel,
} from '../src/gemini.ts'
import { isDefiniteRefusal, ModelRefusedError, type ModelClient, type ModelRequest } from '../src/model.ts'

const KEY = 'gemini-test-key-not-real'
const request = (over: Partial<ModelRequest> = {}): ModelRequest => ({
  model: 'gemini-3.5-flash-lite',
  system: 'Answer the question.',
  maxTokens: 3000,
  messages: [{ role: 'user', content: '<question>Best car film in Pune?</question>' }],
  tools: [{ type: 'google_search', maxUses: 4 }],
  ...over,
})

// Google's documented reply shape, with grounding: two sources, the answer resting on the first and the third chunk.
const GROUNDED = {
  responseId: 'resp-1',
  candidates: [
    {
      content: {
        role: 'model',
        parts: [{ text: 'AutoShield in Pune is a popular choice. ' }, { text: 'Rival also does film.' }],
      },
      finishReason: 'STOP',
      groundingMetadata: {
        webSearchQueries: ['best car film Pune', 'best car film Pune', ' ', 'PPF installers Pune'],
        searchEntryPoint: { renderedContent: '<div>suggestions</div>' },
        groundingChunks: [
          {
            web: {
              uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAA',
              title: 'autoshield.example',
            },
          },
          {
            web: {
              uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/BBB',
              title: 'unused.in',
            },
          },
          {
            web: {
              uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/CCC',
              title: 'Rival.IN',
            },
          },
        ],
        groundingSupports: [
          { segment: { startIndex: 0, endIndex: 39, text: 'AutoShield…' }, groundingChunkIndices: [0] },
          { segment: { startIndex: 40, endIndex: 61, text: 'Rival…' }, groundingChunkIndices: [2, 0] },
        ],
      },
    },
  ],
  usageMetadata: {
    promptTokenCount: 120,
    toolUsePromptTokenCount: 900,
    candidatesTokenCount: 80,
    thoughtsTokenCount: 20,
    cachedContentTokenCount: 50,
    totalTokenCount: 1120,
  },
}

function fakeFetch(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return answer(String(url), init ?? {})
  }) as typeof fetch
  return { calls, fetcher }
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('geminiModel', () => {
  it('sends one generateContent request with Google Search, the key in a header and never in the address', async () => {
    const { calls, fetcher } = fakeFetch(() => json(200, GROUNDED))
    await geminiModel(KEY, { fetcher }).send(request())
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    )
    expect(calls[0]!.url).not.toContain(KEY)
    expect(calls[0]!.init.method).toBe('POST')
    expect((calls[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe(KEY)
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      contents: [{ role: 'user', parts: [{ text: '<question>Best car film in Pune?</question>' }] }],
      systemInstruction: { parts: [{ text: 'Answer the question.' }] },
      tools: [{ google_search: {} }],
      generationConfig: { maxOutputTokens: 3000 },
    })
  })

  it('reads a grounded answer: its text, the sites it rests on, the searches and the tokens', async () => {
    const { fetcher } = fakeFetch(() => json(200, GROUNDED))
    const reply = await geminiModel(KEY, { fetcher }).send(request())
    expect(reply.text).toBe('AutoShield in Pune is a popular choice. Rival also does film.')
    expect(reply.stopReason).toBe('end_turn')
    expect(reply.messageId).toBe('resp-1')
    expect(reply.requestId).toBeNull()
    // The redirect links are replaced by the sites they stand for; the chunk no support points to is left out.
    expect(citedAddresses(reply.content!)).toEqual(['https://autoshield.example/', 'https://rival.in/'])
    // Two distinct non-empty queries: what Google bills.
    expect(reply.usage).toEqual({
      inputTokens: 1020,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      serverToolSearches: 2,
      serverToolFetches: 0,
    })
  })

  it('takes every chunk when the reply has no supports, and skips a bare redirect link', () => {
    const reply = parseGeminiReply({
      responseId: 'r',
      candidates: [
        {
          content: { parts: [{ text: 'An answer.' }] },
          finishReason: 'STOP',
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: 'https://vertexaisearch.cloud.google.com/x', title: 'Some page title' } },
              { web: { uri: 'https://shop.example/page', title: 'Shop page' } },
              { web: { uri: 'https://vertexaisearch.cloud.google.com/y', domain: 'maker.example' } },
            ],
          },
        },
      ],
    })
    expect(citedAddresses(reply.content!)).toEqual(['https://shop.example/page', 'https://maker.example/'])
    expect(reply.usage.serverToolSearches).toBe(0)
  })

  it('leaves out thinking parts and reads a cut-off or blocked answer as not finished', () => {
    const base = (over: Record<string, unknown>) => ({
      candidates: [
        { content: { parts: [{ text: 'thinking', thought: true }, { text: 'Answer.' }] }, ...over },
      ],
    })
    expect(parseGeminiReply(base({ finishReason: 'STOP' })).text).toBe('Answer.')
    expect(parseGeminiReply(base({ finishReason: 'MAX_TOKENS' })).stopReason).toBe('max_tokens')
    expect(parseGeminiReply(base({ finishReason: 'SAFETY' })).stopReason).toBe('refusal')
    expect(parseGeminiReply(base({})).stopReason).toBeNull()
    const blocked = parseGeminiReply({ promptFeedback: { blockReason: 'SAFETY' } })
    expect(blocked).toMatchObject({ text: '', content: [], stopReason: 'refusal' })
  })

  it('a malformed reply is an error that is not a refusal (the call may have been charged)', async () => {
    for (const body of [{}, { candidates: [] }, { candidates: [{ content: { parts: 'x' } }] }, 'text']) {
      const { fetcher } = fakeFetch(() => json(200, body))
      const sent = geminiModel(KEY, { fetcher }).send(request())
      await expect(sent).rejects.toBeInstanceOf(GeminiReplyError)
      await sent.catch((e: unknown) => expect(isDefiniteRefusal(e)).toBe(false))
    }
    const { fetcher } = fakeFetch(() => new Response('not json', { status: 200 }))
    await expect(geminiModel(KEY, { fetcher }).send(request())).rejects.toBeInstanceOf(GeminiReplyError)
  })

  it("a 429 is a definite refusal with Google's reason, and carries no key", async () => {
    const { fetcher } = fakeFetch(() =>
      json(429, { error: { code: 429, message: 'Quota exceeded.', status: 'RESOURCE_EXHAUSTED' } }),
    )
    const error = await geminiModel(KEY, { fetcher })
      .send(request())
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ModelRefusedError)
    expect((error as ModelRefusedError).status).toBe(429)
    expect((error as Error).message).toBe('Gemini answered 429 (RESOURCE_EXHAUSTED: Quota exceeded.).')
    expect((error as Error).message).not.toContain(KEY)
    expect(isDefiniteRefusal(error)).toBe(true)
  })

  it('a 5xx keeps its status but is not a definite refusal (it may have been processed)', async () => {
    const { fetcher } = fakeFetch(() => new Response('oops', { status: 503 }))
    const error = await geminiModel(KEY, { fetcher })
      .send(request())
      .catch((e: unknown) => e)
    expect((error as ModelRefusedError).status).toBe(503)
    expect((error as Error).message).toBe('Gemini answered 503.')
    expect(isDefiniteRefusal(error)).toBe(false)
  })

  it('cuts a request that runs past its time, as a timeout and not a refusal', async () => {
    const { fetcher } = fakeFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    await expect(geminiModel(KEY, { fetcher }).send(request({ timeoutMs: 20 }))).rejects.toBeInstanceOf(
      GeminiTimeoutError,
    )
  })

  it('refuses, before sending anything, what it cannot send', async () => {
    const { calls, fetcher } = fakeFetch(() => json(200, GROUNDED))
    const model = geminiModel(KEY, { fetcher })
    for (const bad of [
      request({ model: 'claude-sonnet-5-5' }),
      request({ outputSchema: { type: 'object' } }),
      request({ tools: [{ type: 'web_search_20260209', maxUses: 2 }] }),
      request({ messages: [{ role: 'assistant', content: [{ type: 'text', text: 'x' }] }] }),
    ]) {
      const error = await model.send(bad).catch((e: unknown) => e)
      expect(isDefiniteRefusal(error)).toBe(true)
    }
    expect(calls).toHaveLength(0)
  })
})

describe('routedModel', () => {
  const recorder = (name: string, seen: string[]): ModelClient => ({
    async send(r) {
      seen.push(`${name}:${r.model}`)
      return {
        text: '',
        content: [],
        messageId: 'm',
        requestId: null,
        stopReason: 'end_turn',
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      }
    },
  })

  it('sends a gemini- model to Gemini and every other to Claude', async () => {
    const seen: string[] = []
    const model = routedModel(recorder('claude', seen), recorder('gemini', seen))
    await model.send(request())
    await model.send(request({ model: 'claude-sonnet-5-5', tools: [] }))
    expect(seen).toEqual(['gemini:gemini-3.5-flash-lite', 'claude:claude-sonnet-5-5'])
  })

  it('with no Gemini key refuses a Gemini request outright (no key: not set up)', async () => {
    const seen: string[] = []
    const error = await routedModel(recorder('claude', seen), null)
      .send(request())
      .catch((e: unknown) => e)
    expect(isDefiniteRefusal(error)).toBe(true)
    expect(seen).toEqual([])
  })
})
