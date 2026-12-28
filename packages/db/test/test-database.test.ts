import { requireDatabase } from '@mkt/test-support'
import pg from 'pg'
import { describe, expect, it } from 'vitest'
import { createTestDatabase } from '../src/testing.ts'

describe('dropping a test database', () => {
  // A pool's end() returns before its connections have closed. Dropping by force in that moment made the server
  // cut them off, and the error they raised failed whole test runs at random.
  it('waits for a connection that is still closing instead of cutting it off', async () => {
    await requireDatabase()
    const db = await createTestDatabase()
    const client = new pg.Client({ connectionString: db.urlFor('migration') })
    const errors: string[] = []
    client.on('error', (error) => errors.push(error.message))
    await client.connect()
    const closing = new Promise((done) => setTimeout(done, 200)).then(() => client.end())
    await db.drop()
    await closing
    expect(errors).toEqual([])
  })
})
