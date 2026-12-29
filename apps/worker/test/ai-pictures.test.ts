import { describe, expect, it, vi } from 'vitest'
import { geminiPhoto, runAiPicture, type AiPictureClient, type AiPictureJob } from '../src/ai-pictures.ts'

const job: AiPictureJob = { id: 'e1', brandId: 'b1', prompt: 'A shop counter. No text.', aspect: '4:3' }
const client = () => ({
  claimAiPicture: vi.fn<AiPictureClient['claimAiPicture']>(async () => null),
  aiPictureImage: vi.fn<AiPictureClient['aiPictureImage']>(async () => undefined),
  aiPictureFailed: vi.fn<AiPictureClient['aiPictureFailed']>(async () => undefined),
})
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const image = {
  candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'aGk=' } }] } }],
}

describe('asking Google for a photo', () => {
  it('sends the words and the shape with the key in a header, and returns the picture', async () => {
    const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => reply(image))
    const bytes = await geminiPhoto('k-123', send)('A shop.', '4:3')
    expect(bytes?.toString()).toBe('hi')
    const [url, init] = send.mock.calls[0]!
    expect(url).toContain('/models/gemini-nano-banana-3:generateContent')
    expect(url).not.toContain('k-123')
    expect(init.headers).toMatchObject({ 'x-goog-api-key': 'k-123' })
    expect(JSON.parse(String(init.body))).toMatchObject({
      contents: [{ parts: [{ text: 'A shop.' }] }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: '4:3', imageSize: '1K' },
      },
    })
  })

  it('returns nothing when the reply holds no picture, and throws when Google refuses the call', async () => {
    const none = geminiPhoto('k', async () => reply({ candidates: [{ finishReason: 'SAFETY' }] }))
    expect(await none('x', '4:3')).toBeNull()
    const thought = geminiPhoto('k', async () =>
      reply({ candidates: [{ content: { parts: [{ thought: true, inlineData: { data: 'aGk=' } }] } }] }),
    )
    expect(await thought('x', '4:3')).toBeNull()
    await expect(geminiPhoto('k', async () => reply({}, 429))('x', '4:3')).rejects.toThrow('429')
  })
})

describe('one AI picture', () => {
  it('hands the photo to the core', async () => {
    const core = client()
    await runAiPicture(job, core, async () => Buffer.from('jpg'))
    expect(core.aiPictureImage).toHaveBeenCalledWith(job, Buffer.from('jpg'))
    expect(core.aiPictureFailed).not.toHaveBeenCalled()
  })

  it('says why when there is no key, no picture or an error, without repeating the words or the key', async () => {
    const lines: unknown[] = []
    for (const [make, why] of [
      [null, 'not_set_up'],
      [async () => null, 'no_picture'],
      [
        async () => {
          throw new Error('A shop counter. No text. k-123')
        },
        'error',
      ],
    ] as const) {
      const core = client()
      await runAiPicture(job, core, make, (line) => lines.push(line))
      expect(core.aiPictureFailed).toHaveBeenCalledWith(job, why)
      expect(core.aiPictureImage).not.toHaveBeenCalled()
    }
    expect(JSON.stringify(lines)).not.toContain('k-123')
    expect(JSON.stringify(lines)).not.toContain('shop')
  })
})
