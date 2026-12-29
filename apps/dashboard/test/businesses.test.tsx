// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Businesses } from '../src/screens/Businesses'
import { FrontPage } from '../src/screens/FrontPage'
import { Dom, sessionAs } from './dom-support'

const replace = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace }),
  usePathname: () => '/',
}))

const biz = (over: Record<string, unknown> = {}) => ({
  id: '6c77c301-7cb4-4c81-8551-1a0fbe6dce41',
  name: 'Greenleaf Organics',
  slug: 'greenleaf',
  status: 'active',
  role: 'brand_admin',
  selfServe: true,
  services: ['seo', 'geo'],
  stopped: false,
  waitingForYou: 5,
  costThisMonth: { usdMicros: '40000000', inrMicros: '3321000000' },
  paidUntil: '2099-01-16',
  ...over,
})
const two = [
  biz(),
  biz({
    id: '7d88d412-8cb5-4d92-9662-1fa0acf1dd52',
    name: 'Greenleaf Café',
    slug: 'cafe',
    services: ['meta'],
    stopped: true,
    waitingForYou: 0,
    role: 'approver',
    costThisMonth: null,
    paidUntil: '2020-01-03',
  }),
]

const dom = new Dom()
beforeEach(() => {
  replace.mockClear()
  dom.start()
})
afterEach(() => dom.stop())

describe('your businesses', () => {
  it('lists every business with its services, what waits, what is stopped, and agent work only where the person may see money', async () => {
    dom.replies.push({ status: 200, body: { items: two } })
    await dom.mount(<Businesses single={false} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Your businesses')
    expect(text).toContain('Greenleaf Organics')
    expect(text).toContain('SEO, GEO')
    expect(text).toContain('5 waiting for you')
    expect(text).toContain('Greenleaf Café')
    expect(text).toContain('Meta campaigns')
    expect(text).toContain('Stopped by you')
    expect(text).toContain('₹3,321')
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toContain('/b/6c77c301-7cb4-4c81-8551-1a0fbe6dce41')
    expect(links).toContain('/b/6c77c301-7cb4-4c81-8551-1a0fbe6dce41/inbox')
  })

  it('sums up every business, dates each paid month and offers to add one', async () => {
    dom.replies.push({ status: 200, body: { items: two } })
    await dom.mount(<Businesses single={false} />, sessionAs('brand_admin'))
    const cards = [...dom.host.querySelectorAll('.kpi-row .panel')].map((c) => c.textContent)
    expect(cards).toEqual([
      'Businesses21 working, 1 stopped',
      'Waiting for you5',
      'Agent work this month₹3,321Included in your fee',
      'Next paid month ends16 Jan 2099',
    ])
    expect(dom.text()).toContain('Paid until 16 Jan 2099')
    expect(dom.text()).toContain('Ended on 3 Jan 2020')
    expect(dom.text()).toContain('How it works with more than one business')
    const link = (text: string) =>
      [...dom.host.querySelectorAll('a')]
        .filter((a) => a.textContent === text)
        .map((a) => a.getAttribute('href'))
    expect(link('Add a business')).toEqual(['/businesses/new'])
    expect(link('Open')).toHaveLength(2)
    expect(link('Approvals')).toContain('/b/6c77c301-7cb4-4c81-8551-1a0fbe6dce41/inbox')
  })

  it('shows what is used of the monthly limit on a card, where the person may see money', async () => {
    dom.replies.push({
      status: 200,
      body: {
        items: [
          biz({ limitUsed: { usedInrMicros: '150000000', limitInr: 6000 } }),
          biz({ id: '7d88d412-8cb5-4d92-9662-1fa0acf1dd52', limitUsed: null }),
        ],
      },
    })
    await dom.mount(<Businesses single={false} />, sessionAs('brand_admin'))
    expect(dom.text().match(/Used .*? limit this month/g)).toEqual([
      'Used ₹150 of your ₹6,000 limit this month',
    ])
  })

  it('does not offer to add a business to someone who only approves', async () => {
    dom.replies.push({ status: 200, body: { items: [biz({ role: 'approver', costThisMonth: null })] } })
    await dom.mount(<Businesses single={false} />, sessionAs('approver'))
    expect(dom.text()).not.toContain('Add a business')
    expect(dom.text()).not.toContain('Agent work this month')
  })

  it('says so when there is no business yet', async () => {
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.mount(<Businesses single={false} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('You have no businesses yet.')
  })

  it('goes straight to the business when there is only one and the page was the front page', async () => {
    dom.replies.push({ status: 200, body: { items: [biz()] } })
    await dom.mount(<Businesses single />, sessionAs('brand_admin'))
    expect(replace).toHaveBeenCalledWith('/b/6c77c301-7cb4-4c81-8551-1a0fbe6dce41')
  })

  it('shows a plain error with a way to try again when the list cannot be read', async () => {
    dom.replies.push({ status: 500, body: { error: { code: 'internal_error', message: 'x' } } })
    await dom.mount(<Businesses single={false} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Try again')
  })
})

describe('the front page', () => {
  const brandsReply = (selfServe: boolean) => ({
    brands: [{ id: 'a', name: 'A', slug: 'a', status: 'active', role: 'brand_admin', selfServe }],
  })
  it('shows the businesses page to a customer', async () => {
    dom.replies.push(
      { status: 200, body: brandsReply(true) },
      { status: 200, body: { items: [biz(), biz({ id: 'x2', name: 'Second' })] } },
    )
    await dom.mount(<FrontPage />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Your businesses')
  })
  it('keeps the brands list for staff-run brands', async () => {
    dom.replies.push({ status: 200, body: brandsReply(false) }, { status: 200, body: brandsReply(false) })
    await dom.mount(<FrontPage />, sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('Your businesses')
  })
  it('takes the platform owner straight into a brand, not to a list of all brands', async () => {
    window.localStorage.removeItem('mkt.lastBrand')
    dom.replies.push({
      status: 200,
      body: {
        brands: [
          { id: 'a', name: 'A', slug: 'a', status: 'active', role: 'owner', selfServe: false },
          { id: 'b', name: 'B', slug: 'b', status: 'active', role: 'owner', selfServe: false },
        ],
      },
    })
    await dom.mount(<FrontPage />, sessionAs('owner'))
    expect(replace).toHaveBeenCalledWith('/b/a')
    expect(dom.text()).not.toContain('All brands')
  })
  it('takes the platform owner back to the brand they were last in', async () => {
    window.localStorage.setItem('mkt.lastBrand', 'b')
    dom.replies.push({
      status: 200,
      body: {
        brands: [
          { id: 'a', name: 'A', slug: 'a', status: 'active', role: 'owner', selfServe: false },
          { id: 'b', name: 'B', slug: 'b', status: 'active', role: 'owner', selfServe: false },
        ],
      },
    })
    await dom.mount(<FrontPage />, sessionAs('owner'))
    expect(replace).toHaveBeenCalledWith('/b/b')
  })
})
