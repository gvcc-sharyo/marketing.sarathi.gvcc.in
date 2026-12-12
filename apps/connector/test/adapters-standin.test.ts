import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { createStandInPlatform } from '../src/adapters/standin-platform.ts'
import { commandOf, standIn } from './support.ts'

const open: Array<{ stop(): Promise<void> }> = []
afterEach(async () => {
  for (const p of open.splice(0)) await p.stop()
})
async function world(timeoutMs?: number) {
  const w = await standIn(timeoutMs)
  open.push(w.platform)
  return w
}

describe('the recorded stand-in platform', () => {
  it('records a post once, with its text and the hash of its picture', async () => {
    const w = await world()
    const bytes = Buffer.from('not really a picture')
    const out = await w.backend.publish(
      w.send({
        media: { mime: 'image/png', bytes, sha256: createHash('sha256').update(bytes).digest('hex') },
      }),
    )
    expect(out).toMatchObject({ kind: 'accepted' })
    const ledger = w.platform.ledger()
    expect(ledger.posts).toHaveLength(1)
    expect(ledger.posts[0]).toMatchObject({
      text: 'The sent words\n\n#water',
      mediaSha256: createHash('sha256').update(bytes).digest('hex'),
      idempotencyKey: '33333333-3333-4333-8333-333333333333',
    })
    expect(ledger.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /oauth/authorize',
      'POST /oauth/token',
      'POST /instagram/posts',
    ])
  })

  it('gives one post to one idempotency key and counts the repeat as a duplicate', async () => {
    const w = await world()
    const a = await w.backend.publish(w.send())
    const b = await w.backend.publish(w.send())
    expect(a).toMatchObject({ kind: 'accepted' })
    expect(b).toEqual(a)
    const ledger = w.platform.ledger()
    expect(ledger.posts).toHaveLength(1)
    expect(ledger.duplicates).toBe(1)
    expect(ledger.requests.at(-1)?.note).toBe('duplicate')
  })

  it('turns each behaviour into the right class of outcome, and the ledger tells whether the post exists', async () => {
    const cases: Array<[string, string, number]> = [
      ['refuse', 'refused', 0],
      ['rate_limit', 'not_sent', 0],
      ['revoke_token', 'auth_lost', 0],
      ['timeout_before_accept', 'unknown', 0],
      ['timeout_after_accept', 'unknown', 1],
      ['drop_after_accept', 'unknown', 1],
      ['slow', 'accepted', 1],
    ]
    for (const [behaviour, kind, posts] of cases) {
      const w = await world(behaviour === 'slow' ? 800 : 150)
      w.platform.script(behaviour as never)
      const out = await w.backend.publish(w.send())
      expect([behaviour, out.kind, w.platform.ledger().posts.length]).toEqual([behaviour, kind, posts])
      if (behaviour === 'rate_limit') expect(out).toMatchObject({ code: 'rate_limit', retryAfterSeconds: 30 })
      await w.platform.stop()
      open.pop()
    }
  })

  it('answers auth_lost for a token the platform revoked, on publish and on find', async () => {
    const w = await world()
    w.platform.script('revoke_token')
    expect(await w.backend.publish(w.send())).toEqual({ kind: 'auth_lost' })
    // The tokens are gone: the next call with the old token fails too.
    expect(await w.backend.publish(w.send())).toEqual({ kind: 'auth_lost' })
    expect(
      await w.backend.find({
        tokens: w.tokens,
        accountId: w.accountId,
        command: commandOf(),
        since: new Date(0),
      }),
    ).toEqual({
      kind: 'auth_lost',
    })
  })

  it('finds a post by its exact text inside the window and nothing for another text', async () => {
    const w = await world()
    await w.backend.publish(w.send())
    const find = (text: string, since = new Date(Date.now() - 60_000)) =>
      w.backend.find({ tokens: w.tokens, accountId: w.accountId, command: commandOf({ text }), since })
    expect(await find('The sent words\n\n#water')).toMatchObject({ kind: 'found' })
    expect(await find('Other words')).toEqual({ kind: 'not_found', platformHealthy: true })
    expect(await find('The sent words\n\n#water', new Date(Date.now() + 60_000))).toEqual({
      kind: 'not_found',
      platformHealthy: true,
    })
  })

  it('cannot tell when the platform is down, and a send to a platform that is down is certainly not sent', async () => {
    const w = await world()
    await w.platform.stop()
    open.pop()
    expect(
      await w.backend.find({
        tokens: w.tokens,
        accountId: w.accountId,
        command: commandOf(),
        since: new Date(0),
      }),
    ).toEqual({
      kind: 'cannot_tell',
    })
    expect(await w.backend.publish(w.send())).toMatchObject({ kind: 'not_sent', code: 'unreachable' })
  })

  it('renews a connection once per refresh token, and confirms a revocation', async () => {
    const w = await world()
    const first = await w.backend.refresh({ tokens: w.tokens })
    expect(first.kind).toBe('refreshed')
    // The old refresh token is spent.
    expect(await w.backend.refresh({ tokens: w.tokens })).toMatchObject({ kind: 'refused' })
    if (first.kind === 'refreshed') {
      expect(await w.backend.revoke({ tokens: first.tokens })).toEqual({ confirmed: true })
    }
    expect(w.platform.ledger().revocations).toBe(1)
  })

  it('can be reset, and a script queues behaviours in order', async () => {
    const platform = await createStandInPlatform()
    open.push(platform)
    platform.script('refuse', 'accept')
    await fetch(`${platform.url}/_script`, {
      method: 'POST',
      body: JSON.stringify({ behaviours: ['rate_limit'] }),
    })
    platform.reset()
    expect(platform.ledger()).toEqual({ requests: [], posts: [], duplicates: 0, revocations: 0 })
  })
})
