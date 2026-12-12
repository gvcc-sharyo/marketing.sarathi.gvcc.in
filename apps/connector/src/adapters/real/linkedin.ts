import type { FindOutcome, PublishOutcome } from '@mkt/shared'
import { classifyPublish, exchange, isNoReply, type HttpReply } from '../classify.ts'
import { NotEnabledError, type ChannelBackend, type FindInput, type SendInput } from '../types.ts'
import type { HttpPlan } from './meta.ts'

// The real LinkedIn backend (plan task 7, O10, R156): written from the public documentation of the Posts API, never run
// against the platform, and switched off unless PLATFORM_LIVE_LINKEDIN=1 and the connection is live. LinkedIn offers
// no idempotency key on a post: a repeat is guarded by the action, and an unknown outcome by looking for the text.

export const LINKEDIN_API = 'https://api.linkedin.com/rest'
const VERSION = '202411'

const headersFor = (accessToken: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${accessToken}`,
  'linkedin-version': VERSION,
  'x-restli-protocol-version': '2.0.0',
  ...extra,
})

export const linkedinInitializeUpload = (i: { ownerUrn: string; accessToken: string }): HttpPlan => ({
  url: `${LINKEDIN_API}/images?action=initializeUpload`,
  method: 'POST',
  headers: headersFor(i.accessToken, { 'content-type': 'application/json' }),
  body: JSON.stringify({ initializeUploadRequest: { owner: i.ownerUrn } }),
})

export const linkedinUploadBytes = (i: {
  uploadUrl: string
  accessToken: string
  media: { mime: string; bytes: Buffer }
}): RequestInit & { url: string } => ({
  url: i.uploadUrl,
  method: 'PUT',
  headers: { authorization: `Bearer ${i.accessToken}`, 'content-type': i.media.mime },
  body: new Uint8Array(i.media.bytes),
})

export const linkedinCreatePost = (i: {
  authorUrn: string
  accessToken: string
  text: string
  imageUrn: string | null
  altText: string
}): HttpPlan => ({
  url: `${LINKEDIN_API}/posts`,
  method: 'POST',
  headers: headersFor(i.accessToken, { 'content-type': 'application/json' }),
  body: JSON.stringify({
    author: i.authorUrn,
    commentary: i.text,
    visibility: 'PUBLIC',
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
    ...(i.imageUrn === null ? {} : { content: { media: { id: i.imageUrn, altText: i.altText } } }),
  }),
})

export const linkedinListPosts = (i: { authorUrn: string; accessToken: string }): HttpPlan => ({
  url: `${LINKEDIN_API}/posts?author=${encodeURIComponent(i.authorUrn)}&q=author&count=25`,
  method: 'GET',
  headers: headersFor(i.accessToken),
})

// 201 Created with the post's URN in the x-restli-id header.
export function readLinkedinPost(r: HttpReply) {
  const urn = r.headers['x-restli-id']
  return urn === undefined || urn === ''
    ? null
    : { postId: urn, url: `https://www.linkedin.com/feed/update/${urn}` }
}

export function readUploadInit(body: unknown): { uploadUrl: string; imageUrn: string } | null {
  const value =
    typeof body === 'object' && body !== null
      ? (body as { value?: { uploadUrl?: unknown; image?: unknown } }).value
      : undefined
  return typeof value?.uploadUrl === 'string' && typeof value.image === 'string'
    ? { uploadUrl: value.uploadUrl, imageUrn: value.image }
    : null
}

export function findLinkedinPost(body: unknown, text: string): FindOutcome {
  const elements =
    typeof body === 'object' && body !== null ? (body as { elements?: unknown }).elements : undefined
  if (!Array.isArray(elements)) return { kind: 'cannot_tell' }
  const same = elements.find((e) => (e as { commentary?: unknown }).commentary === text) as
    { id?: string } | undefined
  return same === undefined
    ? { kind: 'not_found', platformHealthy: true }
    : {
        kind: 'found',
        postId: same.id ?? '',
        url: same.id ? `https://www.linkedin.com/feed/update/${same.id}` : null,
      }
}

export interface LinkedinBackendOptions {
  live: boolean
  fetch?: typeof fetch
  timeoutMs?: number
}

export function createLinkedinBackend(options: LinkedinBackendOptions): ChannelBackend {
  const fetchFn = options.fetch ?? fetch
  const timeout = options.timeoutMs ?? 20_000
  const run = (plan: HttpPlan) =>
    exchange(fetchFn, plan.url, { method: plan.method, headers: plan.headers, body: plan.body }, timeout)
  const notYet = (what: string) => {
    throw new NotEnabledError(`${what} for linkedin`)
  }
  return {
    authorizeUrl: () => notYet('Connecting'),
    exchangeCode: async () => notYet('Connecting'),
    refresh: async () => notYet('Renewing'),
    revoke: async () => notYet('Revoking'),
    async publish(input: SendInput): Promise<PublishOutcome> {
      if (!options.live || !input.connectionLive)
        return {
          kind: 'refused',
          code: 'not_enabled',
          message: 'Sending to this platform is not switched on.',
        }
      const token = input.tokens.accessToken
      const authorUrn = `urn:li:organization:${input.accountId}`
      let imageUrn: string | null = null
      if (input.media !== null) {
        const init = await run(linkedinInitializeUpload({ ownerUrn: authorUrn, accessToken: token }))
        if (isNoReply(init)) return classifyPublish(init, () => null)
        const upload = readUploadInit(init.body)
        if (init.status >= 300 || upload === null) return classifyPublish(init, () => null)
        const put = linkedinUploadBytes({
          uploadUrl: upload.uploadUrl,
          accessToken: token,
          media: input.media,
        })
        const sent = await exchange(fetchFn, put.url, put, timeout)
        // Nothing is posted yet when the upload fails, so a failed upload is never an unknown post.
        if (isNoReply(sent) || sent.status >= 300) return { kind: 'not_sent', code: 'upload_failed' }
        imageUrn = upload.imageUrn
      }
      return classifyPublish(
        await run(
          linkedinCreatePost({
            authorUrn,
            accessToken: token,
            text: input.command.text,
            imageUrn,
            altText: input.command.altText,
          }),
        ),
        readLinkedinPost,
      )
    },
    async find(input: FindInput): Promise<FindOutcome> {
      if (!options.live) return { kind: 'cannot_tell' }
      const reply = await run(
        linkedinListPosts({
          authorUrn: `urn:li:organization:${input.accountId}`,
          accessToken: input.tokens.accessToken,
        }),
      )
      if (isNoReply(reply)) return { kind: 'cannot_tell' }
      if (reply.status === 401) return { kind: 'auth_lost' }
      if (reply.status !== 200) return { kind: 'cannot_tell' }
      return findLinkedinPost(reply.body, input.command.text)
    },
  }
}
