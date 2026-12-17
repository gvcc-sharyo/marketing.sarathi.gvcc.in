// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Spending, lastMonths } from '../src/screens/Spending'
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
  aiTools: null,
  ads: null,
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
    expect(text).toContain('Website checker')
    expect(text).toContain('₹581')
    expect(text).not.toContain('₹1,328')
    expect(text).toContain('AI tools')
    expect(text).toContain('Ads')
    expect(text).toContain('Not used yet')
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

  it('reads another month when it is chosen', async () => {
    dom.replies.push({ status: 200, body: reply() }, { status: 200, body: reply({ month: '2026-11' }) })
    await dom.mount(
      <Spending brandId={brandId} now={Date.parse('2026-12-20T10:00:00Z')} />,
      sessionAs('brand_admin'),
    )
    dom.type('spending-month', '2026-11')
    await dom.settle()
    expect(dom.calls.at(-1)!.url).toContain('/spending?month=2026-11')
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
