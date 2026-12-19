// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StatusBanner } from '../src/frame/StatusBanner'
import { CustomerHome } from '../src/screens/CustomerHome'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const home = (over: Record<string, unknown> = {}) => ({
  results: {
    runsThisMonth: 4,
    costThisMonth: { usdMicros: '10000000', inrMicros: '830000000' },
    lastRuns: [],
  },
  progress: { jobs: { waiting: 0, running: 2, held: 0, dead: 0, finished: 9 } },
  waiting: { awaitingApproval: 3, oldestWaitingSince: '2026-10-18T12:00:00.000Z' },
  problems: { deadJobs: 0, openAlerts: 0, reviewCalls: 0 },
  customer: { limit: { limitInr: 30000, usedInrMicros: '0' }, notConnected: ['linkedin'] },
  ...over,
})
const service = (key: string, name: string, state: string, over: Record<string, unknown> = {}) => ({
  key,
  name,
  plain: `${name} in plain words.`,
  state,
  paused: false,
  periodStart: '2026-12-16',
  periodEnd: '2027-01-15',
  monthlyFeeInrMicros: '6000000000',
  ...over,
})
describe('the customer home', () => {
  it('greets the person, shows what waits, what the agents did, and each service with its state', async () => {
    dom.replies.push(
      { status: 200, body: home() },
      {
        status: 200,
        body: {
          items: [service('seo', 'SEO', 'working'), service('linkedin', 'LinkedIn campaigns', 'setting_up')],
        },
      },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toMatch(/Good (morning|afternoon|evening), Me/)
    expect(text).toContain('Used against your limit')
    expect(text).toContain('of ₹30,000, for AI content and ads')
    expect(text).toContain('Waiting for you')
    expect(text).toContain('3 posts. Open Approvals')
    expect(text).toContain('Agents working now')
    expect(text).not.toContain('Agent work this month')
    expect(text).toContain('Your services')
    expect(text).toContain('SEO')
    expect(text).toContain('Working')
    expect(text).toContain('LinkedIn campaigns')
    expect(text).toContain('Setting up')
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toContain(`/b/${brandId}/inbox`)
    expect(links).toContain(`/b/${brandId}/agents`)
    expect(links).toContain(`/b/${brandId}/spending`)
  })

  it('lists what needs the customer as rows with a button each: approve, then connect', async () => {
    dom.replies.push(
      { status: 200, body: home() },
      {
        status: 200,
        body: { items: [service('seo', 'SEO', 'working'), service('linkedin', 'LinkedIn campaigns', 'working')] },
      },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Needs you')
    expect(text).toContain('3 posts are waiting for your approval')
    expect(text).toContain('Connect your LinkedIn account')
    expect(text).toContain('We cannot post to LinkedIn until you do.')
    const links = [...dom.host.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])
    expect(links).toContainEqual(['Review', `/b/${brandId}/inbox`])
    expect(links).toContainEqual(['Connect', `/b/${brandId}/accounts`])
    // The LinkedIn card asks to connect instead of offering "See what is happening".
    expect(links).toContainEqual(['Connect LinkedIn', `/b/${brandId}/accounts`])
    expect(text).toContain('Connect your LinkedIn account to begin.')
    expect(text).toContain('Setting up')
  })

  it('says nothing needs the customer when nothing does, and that no limit applies without AI content or ads', async () => {
    dom.replies.push(
      {
        status: 200,
        body: home({
          waiting: { awaitingApproval: 0, oldestWaitingSince: null },
          customer: { limit: null, notConnected: [] },
        }),
      },
      { status: 200, body: { items: [service('seo', 'SEO', 'working')] } },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Nothing needs you right now.')
    expect(text).toContain('Nothing is waiting. Open Approvals')
    expect(text).toContain('nothing is charged beyond your fee')
    expect(text).toContain('Order another service')
  })

  it('says what to do when no service has been bought yet', async () => {
    dom.replies.push(
      { status: 200, body: home({ waiting: null, results: null, progress: null }) },
      { status: 200, body: { items: [] } },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('viewer'))
    expect(dom.text()).toContain('No services yet.')
    expect(dom.text()).not.toContain('Agents working now')
  })

  it('shows a paused service as paused by you', async () => {
    dom.replies.push(
      { status: 200, body: home({ waiting: null }) },
      { status: 200, body: { items: [service('seo', 'SEO', 'working', { paused: true })] } },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Paused')
  })

  it('shows a plain error with Try again when the home figures cannot be read', async () => {
    dom.replies.push(
      { status: 500, body: { error: { code: 'internal_error', message: 'x' } } },
      { status: 200, body: { items: [] } },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Try again')
  })
})

describe('the stop banner for a customer', () => {
  const stopped = {
    killSwitch: { active: true, scopes: [{ scope: 'brand' as const, target: null }] },
    shadowMode: false,
    canApprove: true,
    canStop: true,
  }
  it('says "You stopped everything" and offers Start again, not kill-switch words', () => {
    const html = renderToStaticMarkup(
      <StatusBanner brandId="b1" brandName="Greenleaf" status={stopped} overdueCount={0} selfServe />,
    )
    expect(html).toContain('You stopped everything')
    expect(html).toContain('Start again')
    expect(html).toContain('href="/b/b1/agents"')
    expect(html).not.toContain('Kill switch')
  })
  it('names a paused agent in plain words', () => {
    const html = renderToStaticMarkup(
      <StatusBanner
        brandId="b1"
        brandName="Greenleaf"
        status={{
          ...stopped,
          killSwitch: { active: true, scopes: [{ scope: 'agent', target: 'copywriter' }] },
        }}
        overdueCount={0}
        selfServe
      />,
    )
    expect(html).toContain('You paused the Copywriter')
    expect(html).not.toContain('Kill switch')
  })
})
