import type { FindOutcome, PublishOutcome } from '@mkt/shared'
import { classifyPublish, exchange, isNoReply, type HttpReply } from '../classify.ts'
import { NotEnabledError, type ChannelBackend, type FindInput, type SendInput } from '../types.ts'

// The real Meta backend for Instagram and Facebook (plan task 7, O10, R156). Written from the platform's public
// documentation, never run against it: the request builders and reply readers are pure functions, tested on
// documentation-shaped fixtures, and `publish` refuses unless PLATFORM_LIVE_<PLATFORM>=1 and the connection's own
// live switch is on. Connecting, renewing and revoking wait for the app's approval (D1, D2) and refuse until then.

export const GRAPH = 'https://graph.facebook.com/v21.0'

export interface HttpPlan {
  url: string
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string | FormData
}

const form = (fields: Record<string, string>): string => new URLSearchParams(fields).toString()
const FORM_HEADERS = { 'content-type': 'application/x-www-form-urlencoded' }

// Instagram: the picture is fetched by Instagram from an https address, in two steps (make a container, publish it).
// Meta offers no idempotency key on either step: a repeat is guarded by the action (one send) and, when the outcome
// is unknown, by looking for the caption (`find`), never by sending again.
export const instagramCreateContainer = (i: {
  accountId: string
  accessToken: string
  imageUrl: string
  caption: string
  altText: string
}): HttpPlan => ({
  url: `${GRAPH}/${encodeURIComponent(i.accountId)}/media`,
  method: 'POST',
  headers: FORM_HEADERS,
  body: form({ image_url: i.imageUrl, caption: i.caption, alt_text: i.altText, access_token: i.accessToken }),
})

export const instagramPublishContainer = (i: {
  accountId: string
  accessToken: string
  creationId: string
}): HttpPlan => ({
  url: `${GRAPH}/${encodeURIComponent(i.accountId)}/media_publish`,
  method: 'POST',
  headers: FORM_HEADERS,
  body: form({ creation_id: i.creationId, access_token: i.accessToken }),
})

// Facebook Page: a picture post uploads the bytes; a text post is a feed post.
export function facebookPhotoPost(i: {
  pageId: string
  accessToken: string
  caption: string
  media: { mime: string; bytes: Buffer }
}): HttpPlan {
  const body = new FormData()
  body.set('caption', i.caption)
  body.set('published', 'true')
  body.set('access_token', i.accessToken)
  body.set('source', new Blob([new Uint8Array(i.media.bytes)], { type: i.media.mime }), 'post.png')
  return { url: `${GRAPH}/${encodeURIComponent(i.pageId)}/photos`, method: 'POST', headers: {}, body }
}

export const facebookFeedPost = (i: { pageId: string; accessToken: string; message: string }): HttpPlan => ({
  url: `${GRAPH}/${encodeURIComponent(i.pageId)}/feed`,
  method: 'POST',
  headers: FORM_HEADERS,
  body: form({ message: i.message, access_token: i.accessToken }),
})

export const instagramListMedia = (i: { accountId: string; accessToken: string }): HttpPlan => ({
  url: `${GRAPH}/${encodeURIComponent(i.accountId)}/media?${form({ fields: 'id,caption,permalink,timestamp', limit: '25', access_token: i.accessToken })}`,
  method: 'GET',
  headers: {},
})

export const facebookListPosts = (i: { pageId: string; accessToken: string; since: Date }): HttpPlan => ({
  url: `${GRAPH}/${encodeURIComponent(i.pageId)}/posts?${form({ fields: 'id,message,permalink_url,created_time', since: String(Math.floor(i.since.getTime() / 1000)), limit: '25', access_token: i.accessToken })}`,
  method: 'GET',
  headers: {},
})

const str = (value: unknown, key: string): string | null => {
  const v = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined
  return typeof v === 'string' && v !== '' ? v : null
}

// {"id": "<container or post id>"} on Instagram; {"id": ..., "post_id": ...} on a Facebook photo.
export const readInstagramCreate = (r: HttpReply) => {
  const id = str(r.body, 'id')
  return id === null ? null : { postId: id, url: null }
}
export const readInstagramPublish = readInstagramCreate
export function readFacebookPost(r: HttpReply) {
  const id = str(r.body, 'post_id') ?? str(r.body, 'id')
  return id === null ? null : { postId: id, url: `https://www.facebook.com/${id}` }
}

export const classifyMetaReply = classifyPublish

// The caption or message that equals the sent text, among recently listed posts.
export function findInList(
  body: unknown,
  key: 'caption' | 'message',
  url: string,
  text: string,
): FindOutcome {
  const data = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).data : undefined
  if (!Array.isArray(data)) return { kind: 'cannot_tell' }
  const same = data.find((p) => str(p, key) === text)
  return same === undefined
    ? { kind: 'not_found', platformHealthy: true }
    : { kind: 'found', postId: str(same, 'id') ?? '', url: str(same, url) }
}

export interface MetaBackendOptions {
  platform: 'instagram' | 'facebook'
  // PLATFORM_LIVE_INSTAGRAM or PLATFORM_LIVE_FACEBOOK
  live: boolean
  fetch?: typeof fetch
  timeoutMs?: number
}

export function createMetaBackend(options: MetaBackendOptions): ChannelBackend {
  const fetchFn = options.fetch ?? fetch
  const timeout = options.timeoutMs ?? 20_000
  const run = (plan: HttpPlan) =>
    exchange(fetchFn, plan.url, { method: plan.method, headers: plan.headers, body: plan.body }, timeout)
  const notYet = (what: string) => {
    throw new NotEnabledError(`${what} for ${options.platform}`)
  }
  return {
    authorizeUrl: () => notYet('Connecting'),
    exchangeCode: async () => notYet('Connecting'),
    refresh: async () => notYet('Renewing'),
    revoke: async () => notYet('Revoking'),
    async publish(input: SendInput): Promise<PublishOutcome> {
      // Switched off unless both the host and the connection say so; nothing leaves the host before this check.
      if (!options.live || !input.connectionLive)
        return {
          kind: 'refused',
          code: 'not_enabled',
          message: 'Sending to this platform is not switched on.',
        }
      const token = input.tokens.accessToken
      if (options.platform === 'instagram') {
        if (input.mediaUrl === null)
          return { kind: 'refused', code: 'needs_picture', message: 'Instagram needs a picture.' }
        const made = await run(
          instagramCreateContainer({
            accountId: input.accountId,
            accessToken: token,
            imageUrl: input.mediaUrl,
            caption: input.command.text,
            altText: input.command.altText,
          }),
        )
        const container = classifyPublish(made, readInstagramCreate)
        if (container.kind !== 'accepted') return container
        return classifyPublish(
          await run(
            instagramPublishContainer({
              accountId: input.accountId,
              accessToken: token,
              creationId: container.postId,
            }),
          ),
          readInstagramPublish,
        )
      }
      const plan =
        input.media === null
          ? facebookFeedPost({ pageId: input.accountId, accessToken: token, message: input.command.text })
          : facebookPhotoPost({
              pageId: input.accountId,
              accessToken: token,
              caption: input.command.text,
              media: input.media,
            })
      return classifyPublish(await run(plan), readFacebookPost)
    },
    async find(input: FindInput): Promise<FindOutcome> {
      if (!options.live) return { kind: 'cannot_tell' }
      const token = input.tokens.accessToken
      const reply = await run(
        options.platform === 'instagram'
          ? instagramListMedia({ accountId: input.accountId, accessToken: token })
          : facebookListPosts({ pageId: input.accountId, accessToken: token, since: input.since }),
      )
      if (isNoReply(reply)) return { kind: 'cannot_tell' }
      if (reply.status === 401) return { kind: 'auth_lost' }
      if (reply.status !== 200) return { kind: 'cannot_tell' }
      return options.platform === 'instagram'
        ? findInList(reply.body, 'caption', 'permalink', input.command.text)
        : findInList(reply.body, 'message', 'permalink_url', input.command.text)
    },
  }
}
