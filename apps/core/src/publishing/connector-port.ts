import type { AdapterPlatform, FindOutcome, PublishOutcome } from '@mkt/shared'
import { AppError } from '../errors.ts'

// What the core asks of the connection service (plan task 10). The service holds the tokens and speaks to the
// platforms; the core sends it ids and gets outcomes back. Nothing here carries a token, a text or an address.
export interface Connected {
  connectionId: string
  brandId: string
  platform: AdapterPlatform
  accountName: string
}

export interface ConnectorPort {
  startConnect(input: {
    brandId: string
    platform: AdapterPlatform
    userId: string
    redirectUri: string
    mode?: 'real' | 'standin'
  }): Promise<{ authorizeUrl: string }>
  finishConnect(input: { state: string; code: string; userId: string }): Promise<Connected>
  connectStandIn(input: { brandId: string; platform: AdapterPlatform; userId: string }): Promise<Connected>
  // `confirmed` says whether the platform confirmed the revocation (the tokens are gone either way).
  revoke(input: { brandId: string; connectionId: string }): Promise<{ confirmed: boolean }>
  publish(input: { brandId: string; actionId: string }): Promise<PublishOutcome>
  find(input: { brandId: string; actionId: string }): Promise<FindOutcome>
}

// The service is not configured (no CONNECTOR_URL): every call says so in plain words.
export const unavailableConnector: ConnectorPort = (() => {
  const refuse = async (): Promise<never> => {
    throw new AppError(503, 'connector_unavailable', 'Connecting accounts is not available right now.')
  }
  return {
    startConnect: refuse,
    finishConnect: refuse,
    connectStandIn: refuse,
    revoke: refuse,
    publish: refuse,
    find: refuse,
  }
})()
