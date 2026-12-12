import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { classifyPublish, type HttpReply } from '../src/adapters/classify.ts'
import { backendFor } from '../src/adapters/registry.ts'
import {
  GRAPH,
  createMetaBackend,
  facebookFeedPost,
  facebookPhotoPost,
  findInList,
  instagramCreateContainer,
  instagramPublishContainer,
  readFacebookPost,
  readInstagramCreate,
} from '../src/adapters/real/meta.ts'
import {
  LINKEDIN_API,
  createLinkedinBackend,
  findLinkedinPost,
  linkedinCreatePost,
  linkedinInitializeUpload,
  readLinkedinPost,
  readUploadInit,
} from '../src/adapters/real/linkedin.ts'
import { NotEnabledError, type SendInput } from '../src/adapters/types.ts'
import { commandOf } from './support.ts'

const fixture = (name: string): HttpReply & { source: string } =>
  JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8'))

describe('the fixtures say what they are', () => {
  it('every fixture starts by saying it is documentation shaped, not recorded', () => {
    const names = [
      'instagram-create-reply.json',
      'facebook-photo-reply.json',
      'linkedin-post-reply.json',
      'meta-token-error.json',
      'meta-refusal.json',
      'rate-limit.json',
      'malformed.json',
      'linkedin-upload-init.json',
      'instagram-media-list.json',
      'linkedin-posts-list.json',
    ]
    for (const name of names) {
      const text = readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8')
      expect(JSON.parse(text).source, name).toBe('documentation shape, not recorded from the live platform')
      expect(Object.keys(JSON.parse(text))[0], name).toBe('source')
    }
  })
})

describe('the real request builders (pure)', () => {
  it('Instagram: a container from an https picture address, then its publication', () => {
    const create = instagramCreateContainer({
      accountId: '178',
      accessToken: 'TOKEN',
      imageUrl: 'https://x.test/m/abc',
      caption: 'Words #a',
      altText: 'Alt',
    })
    expect([create.method, create.url]).toEqual(['POST', `${GRAPH}/178/media`])
    const form = new URLSearchParams(create.body as string)
    expect(Object.fromEntries(form)).toEqual({
      image_url: 'https://x.test/m/abc',
      caption: 'Words #a',
      alt_text: 'Alt',
      access_token: 'TOKEN',
    })
    const publish = instagramPublishContainer({ accountId: '178', accessToken: 'TOKEN', creationId: '999' })
    expect(publish.url).toBe(`${GRAPH}/178/media_publish`)
    expect(Object.fromEntries(new URLSearchParams(publish.body as string))).toEqual({
      creation_id: '999',
      access_token: 'TOKEN',
    })
  })

  it('Facebook: bytes to the photos edge, or a feed message', async () => {
    const photo = facebookPhotoPost({
      pageId: 'P1',
      accessToken: 'TOKEN',
      caption: 'Words',
      media: { mime: 'image/png', bytes: Buffer.from('png') },
    })
    expect(photo.url).toBe(`${GRAPH}/P1/photos`)
    const body = photo.body as FormData
    expect(body.get('caption')).toBe('Words')
    expect(body.get('published')).toBe('true')
    expect((body.get('source') as File).type).toBe('image/png')
    const feed = facebookFeedPost({ pageId: 'P1', accessToken: 'TOKEN', message: 'Words' })
    expect(feed.url).toBe(`${GRAPH}/P1/feed`)
    expect(Object.fromEntries(new URLSearchParams(feed.body as string))).toEqual({
      message: 'Words',
      access_token: 'TOKEN',
    })
  })

  it('LinkedIn: the versioned Posts API with the author, the words and the image', () => {
    const plan = linkedinCreatePost({
      authorUrn: 'urn:li:organization:55',
      accessToken: 'TOKEN',
      text: 'Words',
      imageUrn: 'urn:li:image:1',
      altText: 'Alt',
    })
    expect([plan.method, plan.url]).toEqual(['POST', `${LINKEDIN_API}/posts`])
    expect(plan.headers['linkedin-version']).toBe('202411')
    expect(plan.headers['x-restli-protocol-version']).toBe('2.0.0')
    expect(JSON.parse(plan.body as string)).toMatchObject({
      author: 'urn:li:organization:55',
      commentary: 'Words',
      lifecycleState: 'PUBLISHED',
      content: { media: { id: 'urn:li:image:1', altText: 'Alt' } },
    })
    expect(linkedinInitializeUpload({ ownerUrn: 'urn:li:organization:55', accessToken: 'T' }).url).toBe(
      `${LINKEDIN_API}/images?action=initializeUpload`,
    )
  })

  it('keeps a stray key out of the request: none of these platforms has an idempotency key', () => {
    const create = instagramCreateContainer({
      accountId: '1',
      accessToken: 'T',
      imageUrl: 'https://x.test/a',
      caption: 'c',
      altText: '',
    })
    expect(Object.keys(create.headers)).not.toContain('idempotency-key')
  })
})

describe('reading the replies', () => {
  it('reads each documented success', () => {
    expect(classifyPublish(fixture('instagram-create-reply.json'), readInstagramCreate)).toEqual({
      kind: 'accepted',
      postId: '17889455560051444',
      url: null,
    })
    expect(classifyPublish(fixture('facebook-photo-reply.json'), readFacebookPost)).toMatchObject({
      kind: 'accepted',
      postId: '1000_1001',
    })
    expect(classifyPublish(fixture('linkedin-post-reply.json'), readLinkedinPost)).toMatchObject({
      kind: 'accepted',
      postId: 'urn:li:share:7000000000000000001',
    })
  })

  it('reads a bad token as auth_lost, a refusal as refused, a 429 as not_sent with the wait, a malformed 200 as unknown', () => {
    expect(classifyPublish(fixture('meta-token-error.json'), readFacebookPost)).toEqual({ kind: 'auth_lost' })
    expect(classifyPublish(fixture('meta-refusal.json'), readFacebookPost)).toEqual({
      kind: 'refused',
      code: 'http_400',
      message: 'The caption is too long',
    })
    expect(classifyPublish(fixture('rate-limit.json'), readFacebookPost)).toEqual({
      kind: 'not_sent',
      code: 'rate_limit',
      retryAfterSeconds: 120,
    })
    expect(classifyPublish(fixture('malformed.json'), readFacebookPost).kind).toBe('unknown')
    expect(classifyPublish({ status: 502, headers: {}, body: null }, readFacebookPost).kind).toBe('unknown')
    expect(classifyPublish({ status: 401, headers: {}, body: null }, readFacebookPost)).toEqual({
      kind: 'auth_lost',
    })
    expect(classifyPublish({ failed: 'after' }, readFacebookPost).kind).toBe('unknown')
    expect(classifyPublish({ failed: 'before' }, readFacebookPost).kind).toBe('not_sent')
  })

  it('reads the upload address and finds a post by its exact words', () => {
    expect(readUploadInit(fixture('linkedin-upload-init.json').body)).toEqual({
      uploadUrl: 'https://www.linkedin.com/dms-uploads/abc',
      imageUrn: 'urn:li:image:C4D00AAA',
    })
    expect(readUploadInit({ value: {} })).toBeNull()
    expect(
      findInList(fixture('instagram-media-list.json').body, 'caption', 'permalink', 'The sent words'),
    ).toMatchObject({ kind: 'found', postId: '17900000000000001' })
    expect(findInList(fixture('instagram-media-list.json').body, 'caption', 'permalink', 'Other')).toEqual({
      kind: 'not_found',
      platformHealthy: true,
    })
    expect(findInList(null, 'caption', 'permalink', 'x')).toEqual({ kind: 'cannot_tell' })
    expect(findLinkedinPost(fixture('linkedin-posts-list.json').body, 'The sent words')).toMatchObject({
      kind: 'found',
    })
  })
})

const send = (over: Partial<SendInput> = {}): SendInput => ({
  tokens: { accessToken: 'TOKEN', refreshToken: null, expiresAt: null },
  accountId: '178',
  command: commandOf(),
  idempotencyKey: '33333333-3333-4333-8333-333333333333',
  media: null,
  mediaUrl: 'https://x.test/m/abc',
  connectionLive: true,
  ...over,
})
const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers })

describe('the real backends are switched off', () => {
  it('refuse with not_enabled and make no network call unless the host and the connection say live', async () => {
    const spy = vi.fn()
    for (const backend of [
      createMetaBackend({ platform: 'instagram', live: false, fetch: spy }),
      createMetaBackend({ platform: 'facebook', live: false, fetch: spy }),
      createLinkedinBackend({ live: false, fetch: spy }),
      // The host is live but the connection's own switch is off.
      createMetaBackend({ platform: 'instagram', live: true, fetch: spy }),
      createLinkedinBackend({ live: true, fetch: spy }),
    ]) {
      const out = await backend.publish(send({ connectionLive: false }))
      expect(out).toMatchObject({ kind: 'refused', code: 'not_enabled' })
    }
    expect(
      await createMetaBackend({ platform: 'instagram', live: false, fetch: spy }).publish(send()),
    ).toMatchObject({ code: 'not_enabled' })
    expect(
      await createMetaBackend({ platform: 'instagram', live: false, fetch: spy }).find({
        tokens: send().tokens,
        accountId: '1',
        command: commandOf(),
        since: new Date(),
      }),
    ).toEqual({ kind: 'cannot_tell' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('refuses to connect, renew or revoke until the platforms approve the app', async () => {
    const meta = createMetaBackend({ platform: 'facebook', live: true })
    expect(() =>
      meta.authorizeUrl({ state: 's', codeChallenge: 'c', redirectUri: 'https://x.test' }),
    ).toThrow(NotEnabledError)
    await expect(meta.refresh({ tokens: send().tokens })).rejects.toThrow(NotEnabledError)
    await expect(createLinkedinBackend({ live: true }).revoke({ tokens: send().tokens })).rejects.toThrow(
      NotEnabledError,
    )
  })

  it('when switched on, Instagram makes a container then publishes it, and a 429 is not_sent with the wait', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      calls.push(String(url))
      return String(url).endsWith('/media') ? reply(200, { id: 'C1' }) : reply(200, { id: 'P1' })
    }) as unknown as typeof fetch
    const out = await createMetaBackend({ platform: 'instagram', live: true, fetch: fetchFn }).publish(send())
    expect(out).toMatchObject({ kind: 'accepted', postId: 'P1' })
    expect(calls).toEqual([`${GRAPH}/178/media`, `${GRAPH}/178/media_publish`])
    const limited = vi.fn(async () =>
      reply(429, { message: 'slow' }, { 'retry-after': '90' }),
    ) as unknown as typeof fetch
    expect(
      await createMetaBackend({ platform: 'facebook', live: true, fetch: limited }).publish(
        send({ mediaUrl: null }),
      ),
    ).toEqual({
      kind: 'not_sent',
      code: 'rate_limit',
      retryAfterSeconds: 90,
    })
    const malformed = vi.fn(async () => reply(200, { nothing: 1 })) as unknown as typeof fetch
    expect(
      (await createMetaBackend({ platform: 'facebook', live: true, fetch: malformed }).publish(send())).kind,
    ).toBe('unknown')
  })

  it('chooses the backend by mode and platform, and refuses a stand-in where stand-ins are not allowed', () => {
    const config = {
      allowStandIn: false,
      standInUrl: undefined,
      live: { instagram: false, facebook: false, linkedin: false },
    }
    expect(() => backendFor('standin', 'instagram', config)).toThrow('not allowed')
    expect(backendFor('real', 'linkedin', config)).toBeDefined()
    expect(
      backendFor('standin', 'instagram', { ...config, allowStandIn: true, standInUrl: 'http://127.0.0.1:1' }),
    ).toBeDefined()
  })
})
