import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { alertsDue, DEFAULT_SETTINGS, type AlertKind } from '../src/spending/limits.ts'
import { api, cast, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

// The Spending limits: what is in force, how the customer changes them, the alerts and the choice at a limit.

let stack: Stack
let c: Cast
const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows
const selection = {
  services: ['seo'],
  platforms: [{ key: 'meta', organic: true, paid: true, adCapInr: 20000 }],
  content: 'ai',
  aiCapInr: 6000,
  aiTools: ['canva'],
}
const spending = async (who: Cast['admin'] = c.admin) =>
  (await who.request('GET', api(c.brandId, '/spending'))).json
const put = (path: string, body: unknown, who: Cast['admin'] = c.admin) =>
  who.request('PUT', api(c.brandId, path), { body })

describe('spending limits', () => {
  beforeAll(async () => {
    stack = await createStack({ realAudit: true })
    c = await cast(stack, 'sl')
    await q('update app.brand set self_serve = true where id = $1', [c.brandId])
  })
  afterAll(async () => stack?.close())

  it('shows no limit before anything is bought, and refuses to set one', async () => {
    expect((await spending()).limits).toBeNull()
    const refused = await put('/spending/limits', { aiCapInr: 1000 })
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('nothing_bought')
  })

  it('shows what was chosen when ordering, with nothing used yet, and the first day of next month', async () => {
    await q(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at)
       values ($1, 'paid', $2::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', $3, $4, now())`,
      [c.brandId, JSON.stringify(selection), `order_sl_${c.brandId}`, c.adminId],
    )
    const view = await spending()
    expect(view.limits).toEqual({
      ai: { limitInr: 6000, usedInrMicros: '0' },
      ads: [{ platform: 'meta', limitInr: 20000, usedInrMicros: '0' }],
      overall: { limitInr: 26000, usedInrMicros: '0', chosen: false },
    })
    expect(view.settings).toEqual(DEFAULT_SETTINGS)
    expect(view.resetsOn).toMatch(/^\d{4}-\d{2}-01$/)
  })

  it('changes the AI limit and the overall limit, audits each with from and to, and keeps the other as it was', async () => {
    expect((await put('/spending/limits', { aiCapInr: 8000 })).status).toBe(200)
    let view = await spending()
    expect(view.limits.ai.limitInr).toBe(8000)
    // The overall limit follows the parts until the customer chooses one.
    expect(view.limits.overall).toMatchObject({ limitInr: 28000, chosen: false })
    expect((await put('/spending/limits', { overallCapInr: 30000 })).status).toBe(200)
    view = await spending()
    expect(view.limits.overall).toMatchObject({ limitInr: 30000, chosen: true })
    expect(view.limits.ai.limitInr).toBe(8000)
    // An ad limit changed where the accounts are shows here too.
    expect((await put('/accounts/meta/cap', { adCapInr: 15000 })).status).toBe(200)
    expect((await spending()).limits.ads[0]).toMatchObject({ platform: 'meta', limitInr: 15000 })
    const rows = await q(
      `select detail from audit.log where action = 'spend_limit.set' and brand_id = $1 order by at, id`,
      [c.brandId],
    )
    expect(rows.map((r) => r.detail)).toEqual([
      { ai: { from: 6000, to: 8000 } },
      { overall: { from: 28000, to: 30000 } },
    ])
  })

  it('refuses nothing to change, a negative or fractional amount, and an unknown field', async () => {
    expect((await put('/spending/limits', {})).status).toBe(400)
    expect((await put('/spending/limits', { aiCapInr: -1 })).status).toBe(400)
    expect((await put('/spending/limits', { aiCapInr: 10.5 })).status).toBe(400)
    expect((await put('/spending/limits', { aiCapInr: 1, other: 1 })).status).toBe(400)
  })

  it('keeps the alerts and the choice at a limit, one change at a time, each audited', async () => {
    const done = await put('/spending/settings', { alertAt50: true, onLimit: 'keep_posting' })
    expect(done.status).toBe(200)
    expect(done.json.settings).toEqual({ ...DEFAULT_SETTINGS, alertAt50: true, onLimit: 'keep_posting' })
    expect((await put('/spending/settings', { alertAt80: false })).status).toBe(200)
    const view = await spending()
    expect(view.settings).toEqual({
      ...DEFAULT_SETTINGS,
      alertAt50: true,
      alertAt80: false,
      onLimit: 'keep_posting',
    })
    // The limits set earlier are not touched by saving the alerts.
    expect(view.limits.ai.limitInr).toBe(8000)
    expect(view.limits.overall.limitInr).toBe(30000)
    expect(
      await q(`select 1 from audit.log where action = 'spend_settings.changed' and brand_id = $1`, [
        c.brandId,
      ]),
    ).toHaveLength(2)
    expect((await put('/spending/settings', {})).status).toBe(400)
    expect((await put('/spending/settings', { onLimit: 'spend_anyway' })).status).toBe(400)
  })

  it('lets the owner and a brand admin change things, nobody else, and never another business', async () => {
    expect((await put('/spending/settings', { alertAt100: true }, c.owner)).status).toBe(200)
    expect((await put('/spending/limits', { aiCapInr: 9000 }, c.approver)).status).toBe(403)
    expect((await put('/spending/settings', { alertAt100: false }, c.viewer)).status).toBe(403)
    expect((await put('/spending/settings', { alertAt100: false }, c.stranger)).status).toBe(404)
  })

  it('does not offer an AI limit to a business that bought no AI content', async () => {
    await q(`update app.checkout_order set selection = $2::jsonb where brand_id = $1`, [
      c.brandId,
      JSON.stringify({ ...selection, content: 'own', aiTools: [], aiCapInr: undefined }),
    ])
    const view = await spending()
    expect(view.limits.ai).toBeNull()
    const refused = await put('/spending/limits', { aiCapInr: 500 })
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe('no_ai_content')
  })
})

describe('which alerts are due', () => {
  const crore = 1_000_000n
  const base = {
    settings: { ...DEFAULT_SETTINGS, alertAt50: true },
    limitInrMicros: 1000n * crore,
    usedInrMicros: 0n,
    expectedByEndInrMicros: 0n,
    alreadySent: new Set<AlertKind>(),
  }
  const due = (over: Partial<typeof base>) => alertsDue({ ...base, ...over })

  it('is quiet when nothing is used', () => {
    expect(due({})).toEqual([])
  })
  it('names each threshold crossed that was asked for, once', () => {
    expect(due({ usedInrMicros: 500n * crore })).toEqual(['at50'])
    expect(due({ usedInrMicros: 800n * crore })).toEqual(['at50', 'at80'])
    expect(due({ usedInrMicros: 1000n * crore })).toEqual(['at50', 'at80', 'at100'])
    expect(due({ usedInrMicros: 800n * crore, alreadySent: new Set<AlertKind>(['at50']) })).toEqual(['at80'])
  })
  it('leaves out what was not asked for', () => {
    expect(
      due({
        usedInrMicros: 1000n * crore,
        settings: { ...DEFAULT_SETTINGS, alertAt80: false, alertAt100: false },
      }),
    ).toEqual([])
  })
  it('warns early when the pace would cross the limit, but not once it has crossed', () => {
    expect(due({ usedInrMicros: 200n * crore, expectedByEndInrMicros: 1200n * crore })).toEqual(['early'])
    expect(due({ usedInrMicros: 200n * crore, expectedByEndInrMicros: 900n * crore })).toEqual([])
    expect(due({ usedInrMicros: 1000n * crore, expectedByEndInrMicros: 1500n * crore })).not.toContain(
      'early',
    )
  })
  it('says nothing about a limit of nothing', () => {
    expect(due({ limitInrMicros: 0n, usedInrMicros: 1n })).toEqual([])
  })
})
