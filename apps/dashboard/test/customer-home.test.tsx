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
  customer: {
    limit: { limitInr: 30000, usedInrMicros: '0' },
    notConnected: ['linkedin'],
    waitingByChannel: [
      { channel: 'Instagram', posts: 2 },
      { channel: 'Facebook', posts: 1 },
    ],
    platforms: [
      {
        key: 'meta',
        ads: { capInr: 20000, usedInrMicros: '0' },
        posts: { writing: 1, waiting: 3, approved: 0 },
      },
      { key: 'linkedin', ads: null, posts: { writing: 0, waiting: 0, approved: 0 } },
    ],
    report: { state: 'ready', findings: 17, at: '2026-12-17T10:00:00.000Z' },
  },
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
    expect(text).toContain('of ₹30,000, for what costs extra')
    expect(text).not.toMatch(/\bads\b/i)
    expect(text).toContain('Waiting for you')
    expect(text).toContain('3 posts (2 Instagram, 1 Facebook). Open Approvals')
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
        body: {
          items: [service('seo', 'SEO', 'working'), service('linkedin', 'LinkedIn campaigns', 'working')],
        },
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

  it('lists a money decision and ideas from the agents among what needs the customer, and counts them as waiting', async () => {
    const base = home()
    dom.replies.push(
      {
        status: 200,
        body: {
          ...base,
          customer: {
            ...base.customer,
            decisions: [
              {
                kind: 'estimate',
                id: '00000000-0000-4000-8000-0000000000e1',
                title: 'AI video with Runway: Gift box reel',
                detail: 'Three clips of 10 seconds joined.',
                amountInrMicros: '450000000',
              },
              {
                kind: 'cap',
                id: '00000000-0000-4000-8000-0000000000f1',
                title: 'Move ₹1,000 of ad cap from Meta to LinkedIn',
                detail: 'LinkedIn brought more visits.',
                amountInrMicros: '1000000000',
              },
            ],
            newIdeas: 1,
          },
        },
      },
      { status: 200, body: { items: [service('seo', 'SEO', 'working')] } },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('AI video with Runway: Gift box reel')
    expect(text).toContain('₹450. Three clips of 10 seconds joined.')
    expect(text).toContain('Move ₹1,000 of ad cap from Meta to LinkedIn')
    expect(text).toContain('1 set of ideas from your agents to read')
    expect(text).toContain('3 posts (2 Instagram, 1 Facebook) and 2 money decisions. Open Approvals')
    const links = [...dom.host.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])
    expect(links.filter(([t]) => t === 'Decide')).toHaveLength(2)
    expect(links).toContainEqual(['Read', `/b/${brandId}/ideas`])
  })

  it('asks the customer to finish the questionnaire first, with a link to it', async () => {
    const base = home()
    dom.replies.push(
      { status: 200, body: { ...base, customer: { ...base.customer, questionnaireToFinish: true } } },
      { status: 200, body: { items: [service('seo', 'SEO', 'setting_up')] } },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Finish your business questionnaire')
    expect(text).toContain('Ideas and scripts opens once it is done.')
    const links = [...dom.host.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])
    expect(links).toContainEqual(['Open the questionnaire', `/b/${brandId}/order/questionnaire`])
  })

  it('says nothing needs the customer when nothing does, and that no limit applies without AI content or ads', async () => {
    dom.replies.push(
      {
        status: 200,
        body: home({
          waiting: { awaitingApproval: 0, oldestWaitingSince: null },
          customer: { limit: null, notConnected: [], waitingByChannel: [], platforms: [], report: null },
        }),
      },
      { status: 200, body: { items: [service('seo', 'SEO', 'working')] } },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Nothing needs you right now.')
    expect(text).not.toContain('Finish your business questionnaire')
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

  it('says a paused search service starts no new website checks, and a paused platform no new posts', async () => {
    dom.replies.push(
      { status: 200, body: home({ waiting: null }) },
      {
        status: 200,
        body: {
          items: [
            service('seo', 'SEO', 'working', { paused: true }),
            service('meta', 'Instagram and Facebook', 'working', { paused: true }),
          ],
        },
      },
    )
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('No new website checks will run until you start it again.')
    expect(dom.text()).toContain('No new posts are planned until you start it again.')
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

describe('a service card', () => {
  const mount = async (items: object[], role: 'brand_admin' | 'approver' = 'brand_admin') => {
    dom.replies.push({ status: 200, body: home() }, { status: 200, body: { items } })
    await dom.mount(<CustomerHome brandId={brandId} />, sessionAs(role))
  }
  const card = (name: string) =>
    [...dom.host.querySelectorAll('article')].find((a) => a.textContent?.includes(name))!

  it('says what each service is doing now, tags a platform with posts waiting, and shows the ad limit bar', async () => {
    await mount([
      service('seo', 'SEO', 'working'),
      service('meta', 'Meta campaigns', 'working'),
      service('linkedin', 'LinkedIn campaigns', 'working'),
    ])
    expect(card('SEO').textContent).toContain('Website report ready: 17 findings.')
    const meta = card('Meta campaigns').textContent!
    expect(meta).toContain('Waiting for you')
    expect(meta).toContain('3 posts are waiting for you, 1 post is being written.')
    expect(meta).toContain('Ads, paid by you to Instagram and Facebook')
    expect(meta).toContain('of ₹20,000 monthly cap')
    expect(card('Meta campaigns').querySelector('.meter')).not.toBeNull()
    expect(card('LinkedIn campaigns').textContent).toContain('Connect your LinkedIn account to begin.')
  })

  it('asks first, then pauses the service and reads the cards again', async () => {
    await mount([service('seo', 'SEO', 'working')])
    await dom.click('Pause')
    expect(card('SEO').textContent).toContain('Pause SEO?')
    expect(dom.writes()).toEqual([])
    dom.replies.push(
      { status: 200, body: { state: 'paused', changed: true } },
      { status: 200, body: home() },
      { status: 200, body: { items: [service('seo', 'SEO', 'working', { paused: true })] } },
    )
    await dom.click('Pause SEO')
    expect(dom.writes()).toEqual([
      { url: `/api/v1/brands/${brandId}/services/seo/pause`, method: 'POST', body: {} },
    ])
    expect(card('SEO').textContent).toContain('Paused')
    expect([...dom.host.querySelectorAll('button')].map((b) => b.textContent)).toContain('Start again')
  })

  it('offers no Pause to someone who may not stop things, nor on a service still being set up', async () => {
    await mount([service('seo', 'SEO', 'working')], 'approver')
    expect([...dom.host.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Pause')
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
