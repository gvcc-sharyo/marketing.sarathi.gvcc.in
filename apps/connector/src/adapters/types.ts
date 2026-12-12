import type { AdapterPlatform, FindOutcome, PreparedCommand, PublishOutcome } from '@mkt/shared'
import type { Tokens } from '../token-store.ts'

// What a channel adapter does (plan task 7). The connection service picks one by the connection's mode and platform;
// a command cannot name a destination, so an adapter sends only to the account its connection was made for.

export interface MediaBytes {
  mime: 'image/png' | 'image/jpeg'
  bytes: Buffer
  sha256: string
}

export interface SendInput {
  tokens: Tokens
  accountId: string
  command: PreparedCommand
  idempotencyKey: string
  media: MediaBytes | null
  // The prepared picture at an https address (Instagram fetches it itself); null when none is served.
  mediaUrl: string | null
  // The connection's own live switch (the owner turns it on with a second factor).
  connectionLive: boolean
}

export interface FindInput {
  tokens: Tokens
  accountId: string
  command: PreparedCommand
  since: Date
}

export interface ConnectResult {
  tokens: Tokens
  accountId: string
  accountName: string
  scopes: string[]
}

export type RefreshResult = { kind: 'refreshed'; tokens: Tokens } | { kind: 'refused'; reason: string }

export interface ChannelBackend {
  authorizeUrl(input: { state: string; codeChallenge: string; redirectUri: string }): string
  exchangeCode(input: { code: string; verifier: string; redirectUri: string }): Promise<ConnectResult>
  refresh(input: { tokens: Tokens }): Promise<RefreshResult>
  // True when the platform confirmed the revocation.
  revoke(input: { tokens: Tokens }): Promise<{ confirmed: boolean }>
  publish(input: SendInput): Promise<PublishOutcome>
  find(input: FindInput): Promise<FindOutcome>
}

// A real backend asked to do what it is not switched on for.
export class NotEnabledError extends Error {
  constructor(what: string) {
    super(`${what} is not enabled`)
    this.name = 'NotEnabledError'
  }
}

export type { AdapterPlatform }
