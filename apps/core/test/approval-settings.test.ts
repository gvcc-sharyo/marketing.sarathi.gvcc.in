import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { contentWorld, type ContentWorld } from './content-support.ts'

// Task 4 of M14: which kinds one button may approve together, per brand.

let w: ContentWorld
beforeAll(async () => {
  w = await contentWorld('approval-settings')
}, 120_000)
afterAll(async () => w?.stack.close())

const path = (brandId: string) => `/api/v1/brands/${brandId}/approval-settings`

describe('bulk kinds in the approval settings', () => {
  it('read as social posts only by default', async () => {
    const { brandId } = await w.fresh({ team: true })
    const reply = await w.owner.request('GET', path(brandId))
    expect(reply.json.bulkKinds).toEqual(['social_post'])
  })

  it('can be set to posts and articles, or none, and the change is audited', async () => {
    const { brandId } = await w.fresh({ team: true })
    const both = await w.owner.request('PATCH', path(brandId), {
      body: { bulkKinds: ['social_post', 'article'] },
    })
    expect(both.status, JSON.stringify(both.json)).toBe(200)
    expect(both.json.bulkKinds).toEqual(['social_post', 'article'])
    const none = await w.admin.request('PATCH', path(brandId), { body: { bulkKinds: [] } })
    expect(none.json.bulkKinds).toEqual([])
    expect((await w.owner.request('GET', path(brandId))).json.bulkKinds).toEqual([])
    const audit = await w.q(
      `select detail from audit.log where brand_id = $1 and action = 'approval_settings.updated' order by seq`,
      [brandId],
    )
    expect(audit).toHaveLength(2)
    expect(audit[0].detail.to.bulkKinds).toEqual(['social_post', 'article'])
    expect(audit[0].detail.from.bulkKinds).toEqual(['social_post'])
  })

  it('refuses a kind that is never bulk, an unknown one and a repeat, and an approver', async () => {
    const { brandId } = await w.fresh({ team: true })
    for (const bulkKinds of [
      ['strategy_brief'],
      ['campaign'],
      ['ad'],
      ['social_post', 'campaign'],
      ['social_post', 'social_post'],
      'social_post',
    ])
      expect((await w.owner.request('PATCH', path(brandId), { body: { bulkKinds } })).status).toBe(400)
    expect((await w.approver.request('PATCH', path(brandId), { body: { bulkKinds: [] } })).status).toBe(403)
    expect((await w.owner.request('GET', path(brandId))).json.bulkKinds).toEqual(['social_post'])
  })
})
