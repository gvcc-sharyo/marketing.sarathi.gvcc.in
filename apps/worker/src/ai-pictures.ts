// Photos made with AI (Google's Nano Banana 3). The worker is the only part of the platform that holds the key and
// reaches the provider: it asks the core for the next approved photo, gets it, and hands the bytes back. The words
// sent and the key are never logged.
export const AI_PICTURE_MODEL = 'gemini-nano-banana-3'
const API = 'https://generativelanguage.googleapis.com/v1beta'
const TIMEOUT_MS = 90_000

export interface AiPictureJob {
  id: string
  brandId: string
  prompt: string
  aspect: '4:3' | '3:2'
}

export type AiPictureFailure = 'not_set_up' | 'no_picture' | 'error'

export interface AiPictureClient {
  claimAiPicture(): Promise<AiPictureJob | null>
  aiPictureImage(job: AiPictureJob, bytes: Buffer): Promise<void>
  aiPictureFailed(job: AiPictureJob, why: AiPictureFailure): Promise<void>
}

// The bytes of the photo, or null when the reply holds none (the provider refused the scene).
export type MakePhoto = (prompt: string, aspect: string) => Promise<Buffer | null>

interface Part {
  thought?: boolean
  inlineData?: { data?: string }
}

export function geminiPhoto(
  apiKey: string,
  send: (url: string, init: RequestInit) => Promise<Response> = fetch,
): MakePhoto {
  return async (prompt, aspect) => {
    const response = await send(`${API}/models/${AI_PICTURE_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: { aspectRatio: aspect, imageSize: '1K' },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`gemini ${response.status}`)
    const json = (await response.json()) as { candidates?: { content?: { parts?: Part[] } }[] }
    const parts = json.candidates?.[0]?.content?.parts ?? []
    // A "thought" part is a draft the model made on the way, not the answer.
    const data = parts.filter((p) => !p.thought && p.inlineData?.data).at(-1)?.inlineData?.data
    return data ? Buffer.from(data, 'base64') : null
  }
}

export async function runAiPicture(
  job: AiPictureJob,
  client: AiPictureClient,
  make: MakePhoto | null,
  log: (line: Record<string, unknown>) => void = () => undefined,
): Promise<void> {
  if (make === null) return client.aiPictureFailed(job, 'not_set_up')
  let bytes: Buffer | null
  try {
    bytes = await make(job.prompt, job.aspect)
  } catch (error) {
    // Only the kind of failure and the provider's status: an error's message could repeat what was sent.
    const status = error instanceof Error ? /^gemini (\d{3})$/.exec(error.message)?.[1] : undefined
    log({ event: 'ai_picture_failed', ...(status ? { status: Number(status) } : {}) })
    return client.aiPictureFailed(job, 'error')
  }
  if (bytes === null) return client.aiPictureFailed(job, 'no_picture')
  await client.aiPictureImage(job, bytes)
}

// Takes one waiting photo at a time, quickly, since someone is waiting on the screen. A hand-over that fails is left
// claimed: the core offers it again after three minutes, three times at most.
export function startAiPictures(options: {
  client: AiPictureClient
  make: MakePhoto | null
  intervalSeconds?: number
  log: (line: Record<string, unknown>) => void
}): { stop(): void } {
  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      for (let i = 0; i < 5; i++) {
        const job = await options.client.claimAiPicture()
        if (job === null) break
        await runAiPicture(job, options.client, options.make, options.log)
      }
    } catch (error) {
      options.log({ event: 'ai_picture_poll_failed', error: error instanceof Error ? error.name : 'Error' })
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), (options.intervalSeconds ?? 5) * 1000)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}

// The core side of the three calls, over the worker's own secret.
export function httpAiPictureClient(baseUrl: string, workerSecret: string): AiPictureClient {
  const headers = { authorization: `Worker ${workerSecret}` }
  const post = async (path: string, init: { headers: Record<string, string>; body: BodyInit }) => {
    const response = await fetch(`${baseUrl}/api/v1/worker/ai-pictures${path}`, {
      method: 'POST',
      headers: { ...headers, ...init.headers },
      body: init.body,
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) throw new Error(`ai-pictures ${response.status}`)
    return response
  }
  const json = { 'content-type': 'application/json' }
  return {
    async claimAiPicture() {
      const response = await post('/claim', { headers: json, body: '{}' })
      return ((await response.json()) as { picture: AiPictureJob | null }).picture
    },
    async aiPictureImage(job, bytes) {
      await post(`/${job.id}/image`, {
        headers: { 'content-type': 'application/octet-stream', 'x-brand-id': job.brandId },
        body: new Uint8Array(bytes),
      })
    },
    async aiPictureFailed(job, why) {
      await post(`/${job.id}/failed`, { headers: json, body: JSON.stringify({ brandId: job.brandId, why }) })
    },
  }
}
