import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { contentWorld, type ContentWorld } from './content-support.ts'
import { viewerOf } from './post-support.ts'

// Task 4 of M14 (R40): the owner sets three colours for post pictures in Settings; the core checks the contrast.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('post-colours')
}, 120_000)
afterAll(async () => w?.stack.close())

const path = (brandId: string) => `/api/v1/brands/${brandId}/post-colours`
const GOOD = { background: '#112233', text: '#ffffff', accent: '#ff8800' }

describe('post colours', () => {
  it('start unset, can be set, read back and reset, and each change is audited', async () => {
    const { brandId } = await w.fresh({ team: true })
    expect((await w.owner.request('GET', path(brandId))).json).toEqual({ colours: null })
    const set = await w.owner.request('PUT', path(brandId), { body: { colours: GOOD } })
    expect(set.status, JSON.stringify(set.json)).toBe(200)
    expect(set.json).toEqual({ colours: GOOD })
    expect((await w.admin.request('GET', path(brandId))).json).toEqual({ colours: GOOD })
    const reset = await w.admin.request('PUT', path(brandId), { body: { colours: null } })
    expect(reset.json).toEqual({ colours: null })
    expect((await w.owner.request('GET', path(brandId))).json).toEqual({ colours: null })
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'brand.post_colours_set' order by seq`,
      [brandId],
    )
    expect(audit).toHaveLength(2)
    expect(audit[0].detail).toMatchObject({ from: null, to: GOOD })
    expect(audit[1].detail).toMatchObject({ from: GOOD, to: null })
  })

  it('refuses white text on #eeeeee, and a colour that is not #rrggbb, in plain words', async () => {
    const { brandId } = await w.fresh({ team: true })
    const low = await w.owner.request('PUT', path(brandId), {
      body: { colours: { background: '#eeeeee', text: '#ffffff', accent: '#ff8800' } },
    })
    expect(low.status).toBe(400)
    expect(low.json.error.message).toMatch(/hard to read/)
    const bad = await w.owner.request('PUT', path(brandId), { body: { colours: { ...GOOD, text: 'red' } } })
    expect(bad.status).toBe(400)
    expect(bad.json.error.message).toMatch(/written like #/)
    expect((await w.owner.request('GET', path(brandId))).json).toEqual({ colours: null })
    expect(
      (await w.owner.request('PUT', path(brandId), { body: { colours: { ...GOOD, extra: 1 } } })).status,
    ).toBe(400)
  })

  it('is for those who edit the profile: an approver and a viewer get 403', async () => {
    const { brandId } = await w.fresh({ team: true })
    const viewer = await viewerOf(w, brandId, 'colours')
    for (const client of [w.approver, viewer]) {
      expect((await client.request('GET', path(brandId))).status).toBe(403)
      expect((await client.request('PUT', path(brandId), { body: { colours: GOOD } })).status).toBe(403)
    }
  })
})
