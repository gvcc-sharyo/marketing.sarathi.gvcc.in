// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Campaigns } from '../src/screens/Campaigns'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/campaigns',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const link = { mode: 'gvcc', handle: 'h', url: null, adAccount: null, addedAt: '2026-12-01' }
const accounts = {
  platforms: [
    { platform: 'meta', organic: true, paid: true, adCapInr: 20000, link },
    { platform: 'linkedin', organic: true, paid: false, adCapInr: null, link: null },
  ],
}
const service = (key: string, state: string) => ({
  key,
  name: key,
  plain: '',
  state,
  paused: state === 'paused',
  periodStart: null,
  periodEnd: null,
  monthlyFeeInrMicros: null,
})
const services = (meta = 'working') => ({ items: [service('meta', meta), service('linkedin', 'setting_up')] })
const spending = {
  month: '2026-12',
  from: '2026-12-01T00:00:00.000Z',
  to: '2027-01-01T00:00:00.000Z',
  agentWork: { total: { usdMicros: '0', inrMicros: '0' }, byAgent: [] },
  fee: { monthlyInrMicros: null, periodStart: null, periodEnd: null },
  limits: null,
  spent: [{ kind: 'ads', source: 'meta', usedInrMicros: '4010000000' }],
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
}

const move = (state = 'waiting') => ({
  id: '00000000-0000-4000-8000-0000000000f1',
  fromPlatform: 'meta',
  toPlatform: 'linkedin',
  amountInr: 1000,
  reason: 'LinkedIn brought more visits for each rupee.',
  state,
  createdAt: '2026-12-20T09:00:00.000Z',
  decidedAt: null,
})

describe('Campaigns', () => {
  it('shows a suggestion to move ad cap with the reason, and changes nothing until a yes', async () => {
    dom.replies.push(
      { status: 200, body: accounts },
      { status: 200, body: services() },
      { status: 200, body: spending },
    )
    dom.replies.push({ status: 200, body: { items: [move()] } })
    await dom.mount(<Campaigns brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Move ₹1,000 of ad cap from Meta to LinkedIn')
    expect(dom.text()).toContain('LinkedIn brought more visits for each rupee.')
    expect(dom.writes()).toHaveLength(0)
    dom.replies.push({ status: 200, body: move('approved') })
    dom.replies.push({ status: 200, body: { items: [move('approved')] } })
    dom.replies.push(
      { status: 200, body: accounts },
      { status: 200, body: services() },
      { status: 200, body: spending },
    )
    await dom.click('Approve the change')
    expect(dom.writes().at(-1)?.url).toContain(
      '/cap-suggestions/00000000-0000-4000-8000-0000000000f1/approve',
    )
    expect(dom.text()).toContain('Done. The two ad caps are changed.')
  })

  it('links a paid platform to its ad details, and no one else sees the link', async () => {
    dom.replies.push(
      { status: 200, body: accounts },
      { status: 200, body: services() },
      { status: 200, body: spending },
    )
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.mount(<Campaigns brandId={brandId} />, sessionAs('brand_admin'))
    const links = [...dom.host.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])
    expect(links).toContainEqual(['Ad details', `/b/${brandId}/campaigns/meta`])
    expect(links.filter(([t]) => t === 'Ad details')).toHaveLength(1)
  })

  it('shows each platform with its state, ad cap, what was spent and the control', async () => {
    dom.replies.push(
      { status: 200, body: accounts },
      { status: 200, body: services() },
      { status: 200, body: spending },
    )
    await dom.mount(<Campaigns brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Meta')
    expect(text).toContain('Instagram and Facebook')
    expect(text).toContain('What runs')
    expect(text).not.toContain('its posts and ads')
    expect(text).toContain('Working')
    expect(text).toContain('₹20,000')
    expect(text).toContain('₹4,010')
    expect(text).toContain('Connect to start')
    expect(dom.buttons('Pause')).toHaveLength(1)
    expect(dom.host.querySelector('a[href$="/accounts"]')?.textContent).toBe('Connect')
    // Results are not invented: nothing yet while the platform works, not started where it does not.
    expect(text).toContain('Nothing yet')
    expect(text).toContain('Not started')
  })

  it('asks before pausing, then pauses the one service and reads the screen again', async () => {
    dom.replies.push(
      { status: 200, body: accounts },
      { status: 200, body: services() },
      { status: 200, body: spending },
    )
    await dom.mount(<Campaigns brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Pause')
    expect(dom.text()).toContain('Pause Meta? No new posts are planned for it until you start it again.')
    expect(dom.writes()).toHaveLength(0)
    dom.replies.push(
      { status: 200, body: { state: 'paused', changed: true } },
      { status: 200, body: accounts },
      { status: 200, body: services('paused') },
      { status: 200, body: spending },
    )
    await dom.click('Pause Meta')
    expect(dom.writes()).toEqual([
      expect.objectContaining({ method: 'POST', url: expect.stringContaining('/services/meta/pause') }),
    ])
    expect(dom.text()).toContain('Paused')
    expect(dom.buttons('Start again')).toHaveLength(1)
  })

  it('keeps it working when the person changes their mind', async () => {
    dom.replies.push(
      { status: 200, body: accounts },
      { status: 200, body: services() },
      { status: 200, body: spending },
    )
    await dom.mount(<Campaigns brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Pause')
    await dom.click('Keep it working')
    expect(dom.writes()).toHaveLength(0)
    expect(dom.text()).not.toContain('Pause Meta?')
  })

  it('gives a viewer the table with no money and no control that writes', async () => {
    dom.replies.push({ status: 200, body: accounts }, { status: 200, body: services() })
    await dom.mount(<Campaigns brandId={brandId} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Working')
    expect(dom.text()).not.toContain('₹4,010')
    expect(dom.buttons('Pause')).toHaveLength(0)
    expect(dom.calls.some((c) => c.url.includes('/spending'))).toBe(false)
  })

  it('says plainly when a platform could not be paused', async () => {
    dom.replies.push(
      { status: 200, body: accounts },
      { status: 200, body: services() },
      { status: 200, body: spending },
    )
    await dom.mount(<Campaigns brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Pause')
    dom.replies.push({ status: 500, body: { error: { code: 'internal', message: 'x' } } })
    await dom.click('Pause Meta')
    expect(dom.text()).toContain('Could not pause Meta. Try again.')
  })

  it('says there are no campaigns before anything is ordered', async () => {
    dom.replies.push(
      { status: 200, body: { platforms: [] } },
      { status: 200, body: { items: [] } },
      { status: 200, body: spending },
    )
    await dom.mount(<Campaigns brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('You have no campaigns yet.')
  })
})
