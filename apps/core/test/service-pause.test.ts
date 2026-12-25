import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { api, cast, statuses, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

// A customer pauses one service and starts it again.

let stack: Stack
let c: Cast
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const url = (key: string, action: string) => api(c.brandId, `/services/${key}/${action}`)
const stateOf = async (key: string) =>
  (
    await q('select state from app.brand_service where brand_id = $1 and service_key = $2', [c.brandId, key])
  )[0]?.state

describe('pausing a service', () => {
  beforeAll(async () => {
    stack = await createStack({ realAudit: true })
    c = await cast(stack, 'sp')
    await q(
      `insert into app.brand_service (brand_id, service_key, state) values
         ($1, 'meta', 'working'), ($1, 'linkedin', 'setting_up'), ($1, 'content', 'working')`,
      [c.brandId],
    )
  })
  afterAll(async () => stack?.close())

  it('pauses a working service and starts it again, each audited', async () => {
    const paused = await c.admin.request('POST', url('meta', 'pause'))
    expect(paused.status).toBe(200)
    expect(paused.json).toEqual({ state: 'paused', changed: true })
    expect(await stateOf('meta')).toBe('paused')
    const resumed = await c.admin.request('POST', url('meta', 'resume'))
    expect(resumed.json).toEqual({ state: 'working', changed: true })
    expect(await stateOf('meta')).toBe('working')
    const log = await q(
      `select action, detail from audit.log where brand_id = $1 and action in ('service.paused', 'service.resumed') order by at`,
      [c.brandId],
    )
    expect(log.map((l) => [l.action, l.detail.service])).toEqual([
      ['service.paused', 'meta'],
      ['service.resumed', 'meta'],
    ])
  })

  it('does nothing, and says so, when the service is already in that state', async () => {
    expect((await c.admin.request('POST', url('meta', 'resume'))).json).toEqual({
      state: 'working',
      changed: false,
    })
    await c.admin.request('POST', url('meta', 'pause'))
    expect((await c.admin.request('POST', url('meta', 'pause'))).json).toEqual({
      state: 'paused',
      changed: false,
    })
    await c.admin.request('POST', url('meta', 'resume'))
  })

  it('refuses a service that is still being set up, one that was not bought, and the AI content credit', async () => {
    expect((await c.admin.request('POST', url('linkedin', 'pause'))).status).toBe(409)
    expect((await c.admin.request('POST', url('google', 'pause'))).status).toBe(404)
    expect((await c.admin.request('POST', url('content', 'pause'))).status).toBe(400)
    expect((await c.admin.request('POST', url('linkedin', 'resume'))).status).toBe(409)
  })

  it('lets those who may stop things do it, and no one else or another business', async () => {
    expect(await statuses(c, 'POST', url('meta', 'pause'))).toEqual([200, 200, 403, 403, 404])
  })
})
