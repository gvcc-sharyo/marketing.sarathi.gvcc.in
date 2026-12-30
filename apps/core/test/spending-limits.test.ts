import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withBrand } from '@mkt/db'
import { recordSpend, spendGate } from '../src/spending/ledger.ts'
import { alertsDue, DEFAULT_SETTINGS, expectedByEnd, type AlertKind } from '../src/spending/limits.ts'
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
    // Plenty of credit, so only the limits under test can refuse.
    await q(
      `insert into app.checkout_order_line (brand_id, order_id, service_key, label, amount_inr_micros)
       select brand_id, id, 'content', 'AI content credit', 100000000000 from app.checkout_order where provider_order_id = $1`,
      [`order_sl_${c.brandId}`],
    )
    const view = await spending()
    expect(view.limits).toEqual({
      ai: { limitInr: 6000, usedInrMicros: '0', expectedInrMicros: '0' },
      ads: [{ platform: 'meta', limitInr: 20000, usedInrMicros: '0', expectedInrMicros: '0' }],
      overall: { limitInr: 26000, usedInrMicros: '0', expectedInrMicros: '0', chosen: false },
    })
    expect(view.spent).toEqual([])
    expect(view.alerts).toEqual([])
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
    // no AI content on the order, and no credit ever paid for
    await q(`delete from app.checkout_order_line where brand_id = $1 and service_key = 'content'`, [
      c.brandId,
    ])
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

describe('the spending ledger', () => {
  let l: Stack
  let k: Cast
  const lq = async (sql: string, params: unknown[] = []) => (await l.db.admin.query(sql, params)).rows
  const sel = {
    services: ['seo'],
    platforms: [{ key: 'meta', organic: true, paid: true, adCapInr: 20000 }],
    content: 'ai',
    aiCapInr: 1000,
    aiTools: ['canva'],
  }
  const INR = 1_000_000n
  const at = (day: number) => new Date(Date.UTC(2026, 9, day, 10))
  const record = (input: { kind: 'ai' | 'ads'; source: string; inr: number }, when: Date) =>
    withBrand(l.appPool, k.brandId, (c) =>
      recordSpend(
        c,
        k.brandId,
        { kind: input.kind, source: input.source, amountInrMicros: BigInt(input.inr) * INR },
        when,
      ),
    )
  const gate = (input: { kind: 'ai' | 'ads'; source: string; inr: number }, when: Date) =>
    withBrand(l.appPool, k.brandId, (c) =>
      spendGate(
        c,
        k.brandId,
        { kind: input.kind, source: input.source, amountInrMicros: BigInt(input.inr) * INR },
        when,
      ),
    )
  const view = async (when = '') => (await k.admin.request('GET', api(k.brandId, `/spending${when}`))).json

  beforeAll(async () => {
    l = await createStack({ realAudit: true })
    k = await cast(l, 'sg')
    await lq('update app.brand set self_serve = true where id = $1', [k.brandId])
    await lq(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at)
       values ($1, 'paid', $2::jsonb, 1000000, 18, 180000, 1180000, 'stand_in', $3, $4, '2026-09-01T00:00:00Z')`,
      [k.brandId, JSON.stringify(sel), `order_sg_${k.brandId}`, k.adminId],
    )
    await lq(
      `insert into app.checkout_order_line (brand_id, order_id, service_key, label, amount_inr_micros)
       select brand_id, id, 'content', 'AI content credit', 100000000000 from app.checkout_order where provider_order_id = $1`,
      [`order_sg_${k.brandId}`],
    )
    // The early warning has its own test; the others count thresholds only.
    await k.admin.request('PUT', api(k.brandId, '/spending/settings'), { body: { alertEarly: false } })
  })
  afterAll(async () => l?.close())

  it('adds what was spent to the bars, by tool, with the pace for the month', async () => {
    await record({ kind: 'ai', source: 'canva', inr: 200 }, at(10))
    await record({ kind: 'ai', source: 'runway', inr: 150 }, at(11))
    await record({ kind: 'ads', source: 'meta', inr: 4000 }, at(12))
    // The clock of the test app is October 2026 (see the spending test above); entries are inside it.
    const v = await view('?month=2026-10')
    expect(v.limits.ai.usedInrMicros).toBe(String(350n * INR))
    expect(v.limits.ads[0]).toMatchObject({ platform: 'meta', usedInrMicros: String(4000n * INR) })
    expect(v.limits.overall.usedInrMicros).toBe(String(4350n * INR))
    expect(v.spent).toEqual([
      { kind: 'ads', source: 'meta', usedInrMicros: String(4000n * INR) },
      { kind: 'ai', source: 'canva', usedInrMicros: String(200n * INR) },
      { kind: 'ai', source: 'runway', usedInrMicros: String(150n * INR) },
    ])
  })

  it('tells each limit alert once a month to those who manage the business, and lists it', async () => {
    // 350 of 1000 is 35%: nothing yet. 200 more is 55%: the 50% alert (asked for: off by default, so switched on).
    await k.admin.request('PUT', api(k.brandId, '/spending/settings'), { body: { alertAt50: true } })
    const before = await lq(
      "select count(*)::int as n from app.notification where brand_id = $1 and kind = 'spend_alert'",
      [k.brandId],
    )
    const r = await record({ kind: 'ai', source: 'canva', inr: 200 }, at(13))
    expect(r.alerts).toEqual([{ kind: 'at50', limit: 'ai' }])
    // Another small spend does not tell it again.
    expect((await record({ kind: 'ai', source: 'canva', inr: 10 }, at(14))).alerts).toEqual([])
    // Crossing 80% and 100% tell once each.
    expect((await record({ kind: 'ai', source: 'runway', inr: 250 }, at(15))).alerts).toEqual([
      { kind: 'at80', limit: 'ai' },
    ])
    expect((await record({ kind: 'ai', source: 'runway', inr: 200 }, at(16))).alerts).toEqual([
      { kind: 'at100', limit: 'ai' },
    ])
    const after = await lq(
      "select count(*)::int as n from app.notification where brand_id = $1 and kind = 'spend_alert'",
      [k.brandId],
    )
    const admins = await lq(
      "select count(*)::int as n from app.membership where brand_id = $1 and role = 'brand_admin'",
      [k.brandId],
    )
    expect(after[0].n - before[0].n).toBe(3 * admins[0].n)
    const v = await view('?month=2026-10')
    expect(v.alerts.map((a: { kind: string; limit: string }) => `${a.limit}:${a.kind}`)).toEqual([
      'ai:at50',
      'ai:at80',
      'ai:at100',
    ])
    // A new month tells them again.
    const nov = await record({ kind: 'ai', source: 'canva', inr: 900 }, new Date(Date.UTC(2026, 10, 3)))
    expect(nov.alerts.map((a) => a.kind)).toEqual(['at50', 'at80'])
  })

  it('does not tell an alert the customer switched off', async () => {
    await k.admin.request('PUT', api(k.brandId, '/spending/settings'), {
      body: { alertAt80: false, alertAt100: false },
    })
    const r = await record({ kind: 'ai', source: 'canva', inr: 1000 }, new Date(Date.UTC(2026, 11, 3)))
    expect(r.alerts.map((a) => a.kind)).not.toContain('at80')
    expect(r.alerts.map((a) => a.kind)).not.toContain('at100')
  })

  it('refuses new spending that would go over a limit, and says what the customer chose for that moment', async () => {
    const dec = new Date(Date.UTC(2026, 11, 5))
    // December so far: 1000 of 1000 on AI.
    expect(await gate({ kind: 'ai', source: 'canva', inr: 1 }, dec)).toEqual({
      ok: false,
      reason: 'over_limit',
      limit: 'ai',
      behaviour: 'pause_and_ask',
    })
    await k.admin.request('PUT', api(k.brandId, '/spending/settings'), { body: { onLimit: 'keep_posting' } })
    expect(await gate({ kind: 'ai', source: 'canva', inr: 1 }, dec)).toMatchObject({
      ok: false,
      behaviour: 'keep_posting',
    })
    // Ads have their own room; the overall limit counts too once the customer lowers it.
    expect(await gate({ kind: 'ads', source: 'meta', inr: 5000 }, dec)).toEqual({ ok: true })
    expect(await gate({ kind: 'ads', source: 'meta', inr: 20001 }, dec)).toMatchObject({
      ok: false,
      limit: 'ads-meta',
    })
    await k.admin.request('PUT', api(k.brandId, '/spending/limits'), { body: { overallCapInr: 10000 } })
    expect(await gate({ kind: 'ads', source: 'meta', inr: 9500 }, dec)).toMatchObject({
      ok: false,
      limit: 'overall',
    })
    // What is on a platform that was not bought, or AI that was not bought, is not for sale to this customer.
    expect(await gate({ kind: 'ads', source: 'google', inr: 1 }, dec)).toMatchObject({
      ok: false,
      reason: 'not_bought',
    })
  })

  it('keeps entries as they were: the application cannot change or remove them, and sees only its own business’s', async () => {
    await withBrand(l.appPool, k.brandId, async (c) => {
      await expect(c.query('update app.spend_entry set amount_inr_micros = 0')).rejects.toThrow()
    })
    await withBrand(l.appPool, k.brandId, async (c) => {
      await expect(c.query('delete from app.spend_entry')).rejects.toThrow()
    })
    const others = await withBrand(
      l.appPool,
      k.brandId,
      async (c) =>
        (await c.query('select 1 from app.spend_entry where brand_id <> $1', [k.brandId])).rowCount,
    )
    expect(others).toBe(0)
  })

  it('warns early when the month’s pace would cross a limit, once, when the customer wants it', async () => {
    await k.admin.request('PUT', api(k.brandId, '/spending/settings'), {
      body: { alertEarly: true, alertAt50: false },
    })
    // August 11th: 400 used of 1000 is 40%, but 400 over a third of the month is far more than 1000.
    const r = await record({ kind: 'ai', source: 'canva', inr: 400 }, new Date(Date.UTC(2026, 7, 11)))
    expect(r.alerts).toEqual([{ kind: 'early', limit: 'ai' }])
    expect(
      (await record({ kind: 'ai', source: 'canva', inr: 10 }, new Date(Date.UTC(2026, 7, 12)))).alerts,
    ).toEqual([])
  })

  it('reads this month’s spending into Home’s limit card', async () => {
    const home = (await k.admin.request('GET', api(k.brandId, '/home'))).json.customer
    expect(BigInt(home.limit.usedInrMicros)).toBeGreaterThanOrEqual(0n)
    expect(home.platforms[0].ads.usedInrMicros).toMatch(/^\d+$/)
  })
})

describe('where the month ends up', () => {
  const from = new Date(Date.UTC(2026, 9, 1))
  const to = new Date(Date.UTC(2026, 10, 1))
  const day = (n: number) => new Date(Date.UTC(2026, 9, n))
  it('spreads what is used over the whole month', () => {
    expect(expectedByEnd(1000n, from, to, day(11))).toBe(3100n)
  })
  it('says nothing about a pace in the first fifth of the month, and counts a finished month as it was', () => {
    expect(expectedByEnd(1000n, from, to, day(3))).toBe(1000n)
    expect(expectedByEnd(1000n, from, to, new Date(Date.UTC(2026, 10, 2)))).toBe(1000n)
  })
})
