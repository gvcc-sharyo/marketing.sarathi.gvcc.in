import { describe, expect, it } from 'vitest'
import { ownBrandFindings, type ProbeRequest } from '../src/access/isolation-probes.ts'

// The own-brand control of isolation test 1, on its own: what it flags, and what a copy with no rows may answer.

const routes = [
  { method: 'get', path: '/brands/:brandId/photos' },
  { method: 'get', path: '/brands/:brandId/orders/:orderId' },
]
const fill = (path: string) => path.replace(':brandId', 'b').replace(':orderId', 'o')
const answering =
  (status: (path: string) => number): ProbeRequest =>
  async (_method, path) => ({ status: status(path), text: '' })

describe('ownBrandFindings', () => {
  it('flags a 404 on any route by default', async () => {
    const found = await ownBrandFindings(
      routes,
      answering((p) => (p.endsWith('/o') ? 404 : 200)),
      fill,
    )
    expect(found).toEqual(["get /brands/:brandId/orders/:orderId: 404 in the person's own brand"])
  })

  it('lets a route that names a row answer 404 when the copy may hold no such row', async () => {
    const found = await ownBrandFindings(
      routes,
      answering((p) => (p.endsWith('/o') ? 404 : 200)),
      fill,
      { rowsMayBeMissing: true },
    )
    expect(found).toEqual([])
  })

  it('still flags a 404 on a route that names only the brand, a 401 and a server error', async () => {
    const options = { rowsMayBeMissing: true }
    expect(
      await ownBrandFindings(
        routes,
        answering(() => 404),
        fill,
        options,
      ),
    ).toEqual(["get /brands/:brandId/photos: 404 in the person's own brand"])
    expect(
      await ownBrandFindings(
        routes,
        answering(() => 401),
        fill,
        options,
      ),
    ).toHaveLength(2)
    expect(
      await ownBrandFindings(
        routes,
        answering(() => 500),
        fill,
        options,
      ),
    ).toHaveLength(2)
  })
})
