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
const today = {
  cards: [],
  ready: [],
  readyMore: 0,
  posted: [],
  more: 0,
  bulk: { allowed: false, count: 0 },
  beingWritten: 0,
  plannedThisWeek: true,
  autoPlan: false,
  autoPlanNote: null,
}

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
      { status: 200, body: today },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Hello, Me')
    expect(text).toContain('Waiting for you')
    expect(text).toContain('3')
    expect(text).toContain('Agents working now')
    expect(text).toContain('₹83')
    expect(text).toContain('Included in your fee')
    expect(text).toContain('Your services')
    expect(text).toContain('SEO')
    expect(text).toContain('Working')
    expect(text).toContain('LinkedIn campaigns')
    expect(text).toContain('Setting up')
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toContain(`/b/${brandId}/inbox`)
    expect(links).toContain(`/b/${brandId}/agents`)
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
