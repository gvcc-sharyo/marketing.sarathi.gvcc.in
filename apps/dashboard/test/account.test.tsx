// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Account } from '../src/screens/Account'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/account',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

// The Invoices section loads first (a child's effect runs before its parent's); its own tests are in
// account-invoices.test.tsx.
const noInvoices = { status: 200, body: { items: [], states: [] } }

// Then the business's own name and website, then the services.
const shop = {
  status: 200,
  body: {
    brandName: 'Greenleaf Organics',
    siteUrl: 'https://greenleaf.example',
    running: [],
    selfServe: true,
    paidAds: false,
    gstPercent: 18,
    sellerStateCode: null,
    states: [],
    payments: 'off',
    services: [],
  },
}

const svc = (key: string, name: string, fee: string | null) => ({
  key,
  name,
  plain: `${name} plain.`,
  state: 'working',
  paused: false,
  periodStart: '2026-12-16',
  periodEnd: '2027-01-15',
  monthlyFeeInrMicros: fee,
})

describe('the account screen', () => {
  it('shows who is signed in, the services with their fees, and where people, stopping and data are handled', async () => {
    dom.replies.push(noInvoices)
    dom.replies.push(shop)
    dom.replies.push({
      status: 200,
      body: { items: [svc('seo', 'SEO', '6000000000'), svc('geo', 'GEO', '5000000000')] },
    })
    await dom.mount(<Account brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Account')
    expect(text).toContain('me@example.test')
    expect(text).toContain('Second sign-in step is on')
    expect(text).toContain('SEO')
    expect(text).toContain('₹6,000')
    expect(text).toContain('GEO')
    expect(text).toContain('₹5,000')
    expect(text).toContain('Monthly total ₹11,000')
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toContain(`/b/${brandId}/settings/users`)
    expect(links).toContain(`/b/${brandId}/agents#stop`)
    expect(links).toContain('/businesses')
    expect(text).toContain('Download your data')
  })

  it('names the business and its website, and says where the GSTIN goes', async () => {
    dom.replies.push(noInvoices)
    dom.replies.push(shop)
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.mount(<Account brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Your business')
    expect(dom.text()).toContain('Greenleaf Organics')
    expect(dom.text()).toContain('https://greenleaf.example')
    // The way to the other businesses sits with the business, not under the person.
    const business = dom.host.querySelector('[aria-labelledby="h-business"]')!
    expect(business.querySelector('a[href="/businesses"]')?.textContent).toBe('All your businesses')
    expect(dom.host.querySelectorAll('a[href="/businesses"]')).toHaveLength(1)
    expect(dom.text()).toContain('GSTIN')
    expect(dom.calls.map((c) => c.url)).toContain(`/api/v1/brands/${brandId}/shop`)
  })

  it('describes a platform as posts only, while paid ads are not on sale', async () => {
    dom.replies.push(noInvoices)
    dom.replies.push(shop)
    dom.replies.push({
      status: 200,
      body: {
        items: [
          { ...svc('meta', 'Meta campaigns', '3500000000'), plain: 'Facebook and Instagram posts and ads.' },
        ],
      },
    })
    await dom.mount(<Account brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Posts on Instagram and Facebook')
    expect(dom.text()).not.toContain('posts and ads')
  })

  it('says until when each service is paid, and how to carry on once it has ended', async () => {
    dom.replies.push(noInvoices)
    dom.replies.push(shop)
    dom.replies.push({
      status: 200,
      body: {
        items: [
          { ...svc('seo', 'SEO', '6000000000'), periodEnd: '2099-01-15' },
          { ...svc('geo', 'GEO', '5000000000'), periodEnd: '2020-01-15' },
          // Ended early: its date is still ahead, and nothing is due on it.
          { ...svc('meta', 'Meta', '5000000000'), state: 'ended', periodEnd: '2099-01-10' },
        ],
      },
    })
    await dom.mount(<Account brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Paid until 15 Jan 2099')
    expect(dom.text()).toContain('Ended on 15 Jan 2020')
    expect(dom.text()).toContain('Nothing is charged automatically.')
    expect(dom.text()).toContain('three days before')
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toContain(`/b/${brandId}/order`)
    // The next date to pay again (the day after the last paid day), and a way to choose services for it.
    expect(dom.text()).toContain('Your next payment is due on 16 Jan 2099.')
    const change = [...dom.host.querySelectorAll('a')].find((a) => a.textContent === 'Change services')
    expect(change?.getAttribute('href')).toBe(`/b/${brandId}/order`)
  })

  it('says there are no services yet instead of an empty table', async () => {
    dom.replies.push(noInvoices)
    dom.replies.push(shop)
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.mount(<Account brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('No services yet.')
    expect(dom.text()).not.toContain('Monthly total')
  })

  it('is for the person who manages the business only', async () => {
    await dom.mount(<Account brandId={brandId} />, sessionAs('approver'))
    expect(dom.text()).toContain('Only the person who manages this business can see the account.')
    expect(dom.calls).toHaveLength(0)
  })

  it('says how long data is kept after stopping, and where to talk to a person', async () => {
    dom.replies.push(noInvoices)
    dom.replies.push(shop)
    dom.replies.push({ status: 200, body: { items: [] } })
    const session = { ...sessionAs('brand_admin'), support: { email: 'help@example.test', whatsapp: null } }
    await dom.mount(<Account brandId={brandId} />, session)
    expect(dom.text()).toContain('kept for 30 days')
    expect(dom.text()).toContain('Talk to a person')
    expect(dom.host.querySelector('a[href="mailto:help@example.test"]')).not.toBeNull()
    dom.stop()
    dom.start()
    dom.replies.push(noInvoices)
    dom.replies.push(shop)
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.mount(<Account brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Ask your account contact.')
  })

  it('shows the AI credit left with a top up, not a paid-until date that credit does not have', async () => {
    dom.replies.push(noInvoices)
    dom.replies.push(shop)
    dom.replies.push({
      status: 200,
      body: {
        items: [svc('seo', 'SEO', '6000000000'), svc('content', 'AI content', null)],
        aiCreditInrMicros: '920000000',
      },
    })
    await dom.mount(<Account brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('₹920 of AI credit left')
    expect(text).not.toContain('AI content plain.')
    expect(text.match(/Paid until/g)).toHaveLength(1)
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toContain(`/b/${brandId}/spending/top-up`)
  })
})
