import type { PreparedCommand } from '@mkt/shared'
import { createStandInPlatform, type StandInPlatform } from '../src/adapters/standin-platform.ts'
import { createStandInBackend } from '../src/adapters/standin-backend.ts'
import type { ChannelBackend, SendInput } from '../src/adapters/types.ts'
import type { Tokens } from '../src/token-store.ts'

export const ITEM = '11111111-1111-4111-8111-111111111111'
export const VERSION = '22222222-2222-4222-8222-222222222222'

export const commandOf = (over: Partial<PreparedCommand> = {}): PreparedCommand => ({
  v: 1,
  platform: 'instagram',
  text: 'The sent words\n\n#water',
  altText: 'A bottle',
  media: null,
  versionId: VERSION,
  versionHash: 'hash-1',
  itemId: ITEM,
  marker: ITEM,
  links: [],
  profileVersionId: null,
  scheduledAt: '2026-12-14T04:30:00.000Z',
  approvedDay: '2026-12-14',
  ...over,
})

export async function standIn(timeoutMs = 400): Promise<{
  platform: StandInPlatform
  backend: ChannelBackend
  tokens: Tokens
  accountId: string
  send(over?: Partial<SendInput>): SendInput
}> {
  const platform = await createStandInPlatform()
  const backend = createStandInBackend({ baseUrl: platform.url, platform: 'instagram', timeoutMs })
  const authorize = await fetch(`${platform.url}/oauth/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uri: 'https://app.example.test/cb', state: 's1' }),
    redirect: 'manual',
  })
  const code = new URL(authorize.headers.get('location')!).searchParams.get('code')!
  const connected = await backend.exchangeCode({
    code,
    verifier: 'v',
    redirectUri: 'https://app.example.test/cb',
  })
  return {
    platform,
    backend,
    tokens: connected.tokens,
    accountId: connected.accountId,
    send: (over = {}) => ({
      tokens: connected.tokens,
      accountId: connected.accountId,
      command: commandOf(),
      idempotencyKey: '33333333-3333-4333-8333-333333333333',
      media: null,
      mediaUrl: null,
      connectionLive: true,
      ...over,
    }),
  }
}
