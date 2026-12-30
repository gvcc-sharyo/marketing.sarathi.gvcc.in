// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Spending, lastMonths } from '../src/screens/Spending'
import { limitsSentence } from '../src/screens/spending-words'
import { act } from 'react'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/spending',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const reply = (over: Record<string, unknown> = {}) => ({
  month: '2026-12',
  from: '2026-12-01T00:00:00.000Z',
  to: '2027-01-01T00:00:00.000Z',
  agentWork: {
    total: { usdMicros: '37000000', inrMicros: '3071000000' },
    byAgent: [
      { agent: 'copywriter', cost: { usdMicros: '14000000', inrMicros: '1162000000' } },
      { agent: 'report_probe', cost: { usdMicros: '5000000', inrMicros: '415000000' } },
      { agent: 'report_explain', cost: { usdMicros: '2000000', inrMicros: '166000000' } },
      { agent: 'summary', cost: { usdMicros: '16000000', inrMicros: '1328000000' } },
    ],
  },
  fee: { monthlyInrMicros: '28320000000', periodStart: '2026-12-16', periodEnd: '2027-01-15' },
  limits: null,
  spent: [],
  alerts: [],
  settings: {
    alertAt50: false,
    alertAt80: true,
    alertAt100: true,
    alertEarly: true,
    alertLowCredit: true,
    alertWaiting: true,
    onLimit: 'pause_and_ask',
  },
  resetsOn: '2027-01-01',
  ...over,
})

describe('the spending screen', () => {
  it('shows the fee, the agents’ work by name (website agents added up, helper left out) and honest not-yet rows', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
    const text = dom.text()
    expect(text).toContain('Your monthly fee')
    expect(text).toContain('₹28,320')
    expect(text).toContain('16 Dec')
    expect(text).toContain('Included in your fee')
    expect(text).toContain('Copywriter')
    expect(text).toContain('₹1,162')
    // report_probe + report_explain = 415 + 166 = 581
    expect(text).toContain('SEO Specialist')
    expect(text).toContain('₹581')
    expect(text).not.toContain('₹1,328')
    expect(text).toContain('Where it went')
    expect(text).toContain('AI tools')
    expect(text).toContain('Not used yet')
    // paid ads are not on sale: a business with none is not told about them
    expect(text).not.toMatch(/\bads?\b|ad platform/i)
    // months are written as words, newest first
    expect([...dom.host.querySelectorAll('#spending-month option')].map((o) => o.textContent)).toEqual([
      'December 2026',
      'November 2026',
      'October 2026',
      'September 2026',
      'August 2026',
      'July 2026',
    ])
    // Nothing is bought, so no limits, and the screen says so rather than showing zeros.
    expect(text).toContain('No limits yet.')
  })

  it('says so when the month has no agent work, and when there is no fee yet', async () => {
    dom.replies.push({
      status: 200,
      body: reply({
        agentWork: { total: { usdMicros: '0', inrMicros: '0' }, byAgent: [] },
        fee: { monthlyInrMicros: null, periodStart: null, periodEnd: null },
      }),
    })
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
    expect(dom.text()).toContain('No agent work this month yet.')
    expect(dom.text()).toContain('No fee yet')
  })

  it('lists the invoices under the spending, each with its download', async () => {
    dom.replies.push(
      { status: 200, body: reply() },
      {
        status: 200,
        body: {
          items: [
            {
              orderId: 'o1',
              invoiceNo: 'INV/2627/000007',
              paidAt: '2026-12-16T05:00:00.000Z',
              totalInrMicros: '21240000000',
              status: 'ready',
            },
          ],
          states: [],
        },
      },
    )
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
    expect(dom.text()).toContain('INV/2627/000007')
    expect(dom.host.querySelector('a[download]')?.getAttribute('href')).toBe(
      `/api/v1/brands/${brandId}/orders/o1/invoice`,
    )
  })

  it('reads another month when it is chosen', async () => {
    // Spending, then the invoices under it, then the month chosen.
    dom.replies.push(
      { status: 200, body: reply() },
      { status: 200, body: { items: [], states: [] } },
      { status: 200, body: reply({ month: '2026-11' }) },
    )
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
    dom.type('spending-month', '2026-11')
    await dom.settle()
    expect(dom.calls.map((c) => c.url)).toContain(`/api/v1/brands/${brandId}/spending?month=2026-11`)
  })

  it('offers this month and the five before it', () => {
    expect(lastMonths(Date.parse('2026-02-10T00:00:00Z'))).toEqual([
      '2026-02',
      '2026-01',
      '2025-12',
      '2025-11',
      '2025-10',
      '2025-09',
    ])
  })

  it('is for the person who manages the business only', async () => {
    await dom.mount(<Spending brandId={brandId} now={0} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Only the person who manages this business can see spending.')
    expect(dom.calls).toHaveLength(0)
  })
})

describe('the limits on the spending screen', () => {
  const limits = {
    ai: { limitInr: 6000, usedInrMicros: '0', expectedInrMicros: '0' },
    ads: [{ platform: 'meta', limitInr: 20000, usedInrMicros: '0', expectedInrMicros: '0' }],
    overall: { limitInr: 26000, usedInrMicros: '0', expectedInrMicros: '0', chosen: false },
  }
  const base = `/api/v1/brands/${brandId}`
  const open = async (over: Record<string, unknown> = {}) => {
    dom.replies.push({ status: 200, body: reply({ limits, ...over }) })
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
  }
  const tick = async (id: string) => {
    act(() => dom.host.querySelector<HTMLInputElement>(`#${id}`)!.click())
    await dom.settle()
  }

  it('shows each limit with what is used, the month reset, and says nothing has been spent', async () => {
    await open()
    const text = dom.text()
    expect(text).toContain('Against your limits')
    expect(text).toContain('AI content')
    expect(text).toContain('₹0 of ₹6,000')
    expect(text).toContain('Meta ads')
    expect(text).toContain('₹0 of ₹20,000')
    expect(text).toContain('Overall limit')
    expect(text).toContain('₹0 of ₹26,000')
    expect(text).toContain('Resets on 1 January')
    expect(text).toContain('Nothing has been spent against your limits yet.')
    expect(text).toContain('The ad limit is what you allow to be paid to the ad platform')
    expect(dom.host.querySelectorAll('[role="progressbar"]')).toHaveLength(3)
  })

  it('speaks of an ad limit only to a business that has one', async () => {
    await open({ limits: { ...limits, ads: [] } })
    expect(dom.text()).toContain('A limit is a cap you set.')
    expect(dom.text()).not.toContain('The ad limit')
  })

  it('shows no AI bar for a business that bought no AI content', async () => {
    await open({ limits: { ...limits, ai: null } })
    expect(dom.text()).not.toContain('Designs and videos made for you')
    expect(dom.host.querySelectorAll('[role="progressbar"]')).toHaveLength(2)
  })

  it('shows the recommended alerts on and 50% off, and saves a change at once', async () => {
    await open()
    const at = (id: string) => dom.host.querySelector<HTMLInputElement>(`#${id}`)!.checked
    expect([at('alert-alertAt50'), at('alert-alertAt80'), at('alert-alertAt100')]).toEqual([
      false,
      true,
      true,
    ])
    dom.replies.push({
      status: 200,
      body: { settings: { ...reply().settings, alertAt50: true } },
    })
    await tick('alert-alertAt50')
    expect(dom.writes()).toEqual([
      { url: `${base}/spending/settings`, method: 'PUT', body: { alertAt50: true } },
    ])
    expect(at('alert-alertAt50')).toBe(true)
  })

  it('puts a tick back and says why when the change is refused', async () => {
    await open()
    dom.replies.push({ status: 403, body: { error: { code: 'forbidden', message: 'x' } } })
    await tick('alert-alertAt50')
    expect(dom.host.querySelector<HTMLInputElement>('#alert-alertAt50')!.checked).toBe(false)
    expect(dom.text()).toContain('Only the owner and brand admins can change this.')
  })

  it('keeps the choice at a limit', async () => {
    await open()
    expect(dom.host.querySelector<HTMLInputElement>('#onlimit-pause_and_ask')!.checked).toBe(true)
    dom.replies.push({
      status: 200,
      body: { settings: { ...reply().settings, onLimit: 'keep_posting' } },
    })
    await tick('onlimit-keep_posting')
    expect(dom.writes()[0]).toEqual({
      url: `${base}/spending/settings`,
      method: 'PUT',
      body: { onLimit: 'keep_posting' },
    })
    expect(dom.host.querySelector<HTMLInputElement>('#onlimit-keep_posting')!.checked).toBe(true)
  })

  it('raises the AI limit and an ad limit, sending only what changed, and reads the screen again', async () => {
    await open()
    await dom.click('Raise a limit (free)')
    dom.type('limit-ai', '8,000')
    dom.type('limit-ads-meta', '25000')
    dom.replies.push(
      { status: 200, body: { ok: true } },
      { status: 200, body: { platform: 'meta' } },
      {
        status: 200,
        body: reply({
          limits: {
            ai: { limitInr: 8000, usedInrMicros: '0', expectedInrMicros: '0' },
            ads: [{ platform: 'meta', limitInr: 25000, usedInrMicros: '0', expectedInrMicros: '0' }],
            overall: { limitInr: 33000, usedInrMicros: '0', expectedInrMicros: '0', chosen: false },
          },
        }),
      },
    )
    await dom.submit('Save limits')
    expect(dom.writes()).toEqual([
      { url: `${base}/spending/limits`, method: 'PUT', body: { aiCapInr: 8000 } },
      { url: `${base}/accounts/meta/cap`, method: 'PUT', body: { adCapInr: 25000 } },
    ])
    expect(dom.text()).toContain('₹0 of ₹8,000')
    expect(dom.text()).toContain('₹0 of ₹33,000')
    expect(dom.text()).toContain('Saved. Your new limits are in force.')
  })

  it('does not send a limit that is not whole rupees, and says which one', async () => {
    await open()
    await dom.click('Raise a limit (free)')
    dom.type('limit-ai', '80.5')
    await dom.submit('Save limits')
    expect(dom.writes()).toEqual([])
    expect(dom.text()).toContain('AI content: Use whole rupees, like 6000.')
  })
})

describe('what has been spent', () => {
  const M = (n: number) => String(BigInt(n) * 1_000_000n)
  const spentLimits = {
    ai: { limitInr: 1000, usedInrMicros: M(850), expectedInrMicros: M(1500) },
    ads: [{ platform: 'meta', limitInr: 20000, usedInrMicros: M(4000), expectedInrMicros: M(9000) }],
    overall: { limitInr: 21000, usedInrMicros: M(4850), expectedInrMicros: M(10500), chosen: false },
  }
  const open = async (over: Record<string, unknown> = {}) => {
    dom.replies.push({
      status: 200,
      body: reply({
        limits: spentLimits,
        spent: [
          { kind: 'ads', source: 'meta', usedInrMicros: M(4000) },
          { kind: 'ai', source: 'canva', usedInrMicros: M(480) },
          { kind: 'ai', source: 'runway', usedInrMicros: M(370) },
        ],
        alerts: [
          { kind: 'at50', limit: 'ai', at: '2026-12-10T10:00:00.000Z' },
          { kind: 'at80', limit: 'ai', at: '2026-12-15T10:00:00.000Z' },
          { kind: 'early', limit: 'ads-meta', at: '2026-12-16T10:00:00.000Z' },
        ],
        ...over,
      }),
    })
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
  }

  it('shows the used amount on each bar, a dashed pace mark and the pace in words, and 85% as a warning', async () => {
    await open()
    const text = dom.text()
    expect(text).toContain('₹850 of ₹1,000')
    expect(text).toContain('₹4,000 of ₹20,000')
    expect(text).toContain('At today’s pace the month ends at ₹1,500, which is over this limit.')
    expect(text).toContain('At today’s pace the month ends at ₹9,000.')
    expect(text).not.toContain('Nothing has been spent against your limits yet.')
    expect(dom.host.querySelectorAll('.meter .pace')).toHaveLength(3)
    expect(dom.host.querySelector('[role="progressbar"]')!.className).toContain('warn')
  })

  it('lists the alerts already told this month in words', async () => {
    await open()
    const text = dom.text()
    expect(text).toContain('Told so far this month')
    expect(text).toContain('AI content reached 50%.')
    expect(text).toContain('AI content reached 80%.')
    expect(text).toContain('On pace to reach the limit for Meta ads before the month ends.')
  })

  it('shows what each tool and platform cost, and the total counted against the limit', async () => {
    await open()
    const text = dom.text()
    expect(text).toContain('Canva')
    expect(text).toContain('₹480')
    expect(text).toContain('Runway')
    expect(text).toContain('₹370')
    expect(text).toContain('Meta ads')
    expect(text).toContain('Counted against your limit so far: ₹4,850')
  })

  it('shows no pace for a month that is over', async () => {
    dom.replies.push({ status: 200, body: reply({ limits: spentLimits }) })
    dom.replies.push({ status: 200, body: reply({ month: '2026-11', limits: spentLimits }) })
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
    dom.type('spending-month', '2026-11')
    await dom.settle()
    expect(dom.host.querySelectorAll('.meter .pace')).toHaveLength(0)
    expect(dom.text()).not.toContain('At today’s pace')
  })
})

describe('the limits in a sentence', () => {
  const name = (k: string) => (k === 'meta' ? 'Meta' : k)
  const rupees = (n: number) => `₹${n}`
  it('names every part and the overall limit', () => {
    expect(
      limitsSentence(
        { ai: { limitInr: 6 }, ads: [{ platform: 'meta', limitInr: 20 }], overall: { limitInr: 30 } },
        name,
        rupees,
      ),
    ).toBe('₹6 for AI content, ₹20 for Meta ads, and ₹30 for both together')
    expect(
      limitsSentence(
        {
          ai: { limitInr: 6 },
          ads: [
            { platform: 'meta', limitInr: 20 },
            { platform: 'google', limitInr: 5 },
          ],
          overall: { limitInr: 31 },
        },
        name,
        rupees,
      ),
    ).toBe('₹6 for AI content, ₹20 for Meta ads, ₹5 for google ads, and ₹31 for all together')
  })
  it('names one part alone, and nothing when there is nothing', () => {
    expect(
      limitsSentence(
        { ai: null, ads: [{ platform: 'meta', limitInr: 20 }], overall: { limitInr: 20 } },
        name,
        rupees,
      ),
    ).toBe('₹20 for Meta ads')
    expect(limitsSentence({ ai: null, ads: [], overall: null }, name, rupees)).toBeNull()
    expect(limitsSentence(null, name, rupees)).toBeNull()
  })
})

describe('the AI credit on the spending screen', () => {
  const credit = {
    balanceInrMicros: '1080000000',
    addedInrMicros: '4000000000',
    expires: { on: '2027-10-20', amountInrMicros: '80000000' },
    lowBelowInr: 200,
  }
  const open = async (over: Record<string, unknown>) => {
    dom.replies.push({ status: 200, body: reply(over) })
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
  }

  it('shows what is left of what was added, when some of it runs out, and the way to top up', async () => {
    await open({ credit })
    const text = dom.text()
    expect(text).toContain('₹1,080 left')
    expect(text).toContain('of ₹4,000 added')
    expect(text).toContain('₹80 of it is valid until 20 October 2027')
    expect(dom.host.querySelector(`a[href="/b/${brandId}/spending/top-up"]`)?.textContent).toBe(
      'Top up AI credit',
    )
    expect(text).not.toContain('running low')
  })

  it('says when the credit is running low, and when it is used up', async () => {
    await open({ credit: { ...credit, balanceInrMicros: '150000000' } })
    expect(dom.text()).toContain('Your AI credit is running low.')
    dom.stop()
    dom.start()
    await open({ credit: { ...credit, balanceInrMicros: '0', expires: null } })
    expect(dom.text()).toContain('Nothing new is made with AI until you top up.')
  })

  it('says nothing about credit to a business that has no AI content', async () => {
    await open({ credit: null })
    expect(dom.text()).not.toContain('AI credit added')
    expect(dom.host.querySelector(`a[href="/b/${brandId}/spending/top-up"]`)).toBeNull()
  })

  it('names the low credit alert already told this month', async () => {
    const limits = {
      ai: { limitInr: 1000, usedInrMicros: '0', expectedInrMicros: '0' },
      ads: [],
      overall: { limitInr: 1000, usedInrMicros: '0', expectedInrMicros: '0', chosen: false },
    }
    await open({
      credit,
      limits,
      alerts: [{ kind: 'lowCredit', limit: 'ai', at: '2026-12-19T10:00:00.000Z' }],
    })
    expect(dom.text()).toContain('Your AI credit fell below ₹200.')
  })
})
