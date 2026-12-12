import type { Pool, PoolClient } from '@mkt/db'
import { withBrand } from '@mkt/db'
import {
  decryptToken,
  encryptToken,
  newDataKey,
  rewrapDataKey,
  unwrapDataKey,
  wrapDataKey,
} from './crypto.ts'

// A connection's tokens as the platform gave them. Held in memory only for as long as one call needs them.
export interface Tokens {
  accessToken: string
  refreshToken: string | null
  // When the access token stops working, if the platform said.
  expiresAt: string | null
}

export interface TokenStore {
  save(client: PoolClient, brandId: string, connectionId: string, tokens: Tokens): Promise<void>
  read(client: PoolClient, brandId: string, connectionId: string, lock?: boolean): Promise<Tokens | null>
  remove(client: PoolClient, brandId: string, connectionId: string): Promise<void>
  // Encrypts and decrypts a small secret (the PKCE verifier) with the brand's data key.
  seal(
    client: PoolClient,
    brandId: string,
    aad: string,
    plaintext: string,
  ): Promise<{ ciphertext: Buffer; nonce: Buffer }>
  unseal(
    client: PoolClient,
    brandId: string,
    aad: string,
    sealed: { ciphertext: Buffer; nonce: Buffer },
  ): Promise<string>
}

// Every call runs inside `withBrand`, so row security shows only the brand's rows. The data key is made on first use.
export function createTokenStore(master: Buffer): TokenStore {
  async function dataKey(client: PoolClient, brandId: string): Promise<Buffer> {
    const found = await client.query<{ wrapped_key: Buffer }>(
      'select wrapped_key from secrets.data_key where brand_id = $1',
      [brandId],
    )
    if (found.rows[0] !== undefined) return unwrapDataKey(master, found.rows[0].wrapped_key)
    const key = newDataKey()
    await client.query(
      'insert into secrets.data_key (brand_id, wrapped_key) values ($1, $2) on conflict (brand_id) do nothing',
      [brandId, wrapDataKey(master, key)],
    )
    // Another call may have made the key first: the stored one is the one everybody uses.
    const stored = await client.query<{ wrapped_key: Buffer }>(
      'select wrapped_key from secrets.data_key where brand_id = $1',
      [brandId],
    )
    return unwrapDataKey(master, stored.rows[0]!.wrapped_key)
  }
  const aadOf = (brandId: string, connectionId: string) => `${brandId}:${connectionId}`
  return {
    async save(client, brandId, connectionId, tokens) {
      const key = await dataKey(client, brandId)
      const sealed = encryptToken(key, JSON.stringify(tokens), aadOf(brandId, connectionId))
      await client.query(
        `insert into secrets.connection_token (connection_id, brand_id, ciphertext, nonce, key_version)
         values ($1, $2, $3, $4, 1)
         on conflict (connection_id) do update set ciphertext = excluded.ciphertext, nonce = excluded.nonce, updated_at = now()`,
        [connectionId, brandId, sealed.ciphertext, sealed.nonce],
      )
    },
    async read(client, brandId, connectionId, lock = false) {
      const found = await client.query<{ ciphertext: Buffer; nonce: Buffer }>(
        `select ciphertext, nonce from secrets.connection_token where connection_id = $1 and brand_id = $2${lock ? ' for update' : ''}`,
        [connectionId, brandId],
      )
      const row = found.rows[0]
      if (row === undefined) return null
      const key = await dataKey(client, brandId)
      return JSON.parse(decryptToken(key, row, aadOf(brandId, connectionId))) as Tokens
    },
    async remove(client, brandId, connectionId) {
      await client.query('delete from secrets.connection_token where connection_id = $1 and brand_id = $2', [
        connectionId,
        brandId,
      ])
    },
    async seal(client, brandId, aad, plaintext) {
      return encryptToken(await dataKey(client, brandId), plaintext, aad)
    },
    async unseal(client, brandId, aad, sealed) {
      return decryptToken(await dataKey(client, brandId), sealed, aad)
    },
  }
}

// A master key change: every brand's data key is wrapped again under the new master key. The tokens are not touched.
// The brands are named by the caller (the connection role cannot list them: row security shows it only one brand).
export async function rewrapAll(
  pool: Pool,
  brandIds: readonly string[],
  oldMaster: Buffer,
  newMaster: Buffer,
): Promise<number> {
  let done = 0
  for (const brandId of brandIds) {
    await withBrand(pool, brandId, async (client) => {
      const found = await client.query<{ wrapped_key: Buffer }>(
        'select wrapped_key from secrets.data_key where brand_id = $1 for update',
        [brandId],
      )
      if (found.rows[0] === undefined) return
      await client.query(
        'update secrets.data_key set wrapped_key = $2, key_version = key_version + 1 where brand_id = $1',
        [brandId, rewrapDataKey(oldMaster, newMaster, found.rows[0].wrapped_key)],
      )
      done += 1
    })
  }
  return done
}
