// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SiteHome } from '../src/screens/site/SiteHome'
import { inr, orderLines } from '../src/screens/site/site-data'
import { Dom, sessionAs } from './dom-support'

const pushed: string[] = []
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (to: string) => pushed.push(to), replace: () => {} }),
  usePathname: () => '/',
}))

const dom = new Dom()
beforeEach(() => {
  pushed.length = 0
  dom.start()
})
afterEach(() => dom.stop())

describe('rupees', () => {
  it('group the digits the Indian way', () => {
    expect(inr(0)).toBe('₹0')
    expect(inr(999)).toBe('₹999')
    expect(inr(4665)).toBe('₹4,665')
    expect(inr(123456)).toBe('₹1,23,456')
    expect(inr(12345678.4)).toBe('₹1,23,45,678')
  })
})

describe('the order on the public site', () => {
  const picked = { SEO: true, AEO: false, GEO: true }
  it('adds services, campaigns for each platform and the AI credit, then 18% tax', () => {
    const o = orderLines({ picked, campaigns: true, platformCount: 2, source: 'both' })
    expect(o.lines.map((l) => [l.label, l.amount])).toEqual([
      ['SEO', 6000],
      ['GEO', 5000],
      ['Campaigns, 2 platforms', 7000],
      ['AI content credit', 6000],
    ])
    expect(o.subtotal).toBe(24000)
    expect(o.gst).toBe(4320)
    expect(o.total).toBe(28320)
  })
  it('leaves out the credit when the owner uploads everything, and campaigns with no platform', () => {
    const o = orderLines({ picked, campaigns: true, platformCount: 0, source: 'own' })
    expect(o.lines.map((l) => l.label)).toEqual(['SEO', 'GEO'])
    expect(o.total).toBe(11000 * 1.18)
  })
  it('is empty when nothing is chosen', () => {
    const none = { SEO: false, AEO: false, GEO: false }
    expect(orderLines({ picked: none, campaigns: false, platformCount: 0, source: 'own' }).subtotal).toBe(0)
  })
})

describe('the public homepage', () => {
  it('has the sections of the design, in order, and sends a visitor to sign in or to the free check', async () => {
    await dom.mount(<SiteHome />, sessionAs('brand_admin'))
    const headings = [...dom.host.querySelectorAll('h1, h2')].map((h) => h.textContent)
    expect(headings).toEqual([
      'A marketing team you can watch, and stop any time.',
      'Choose what you need. The price moves as you choose.',
      'From choosing to agents at work, in one sitting.',
      'See where you stand before you pay anything.',
      'A named team, each with one job.',
      'Your content, or made for you. Your choice.',
      'Questions people ask before they buy.',
      'Start with the free check.',
    ])
    const hrefs = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toContain('/sign-in')
    expect(hrefs).toContain('/sign-up')
    expect(hrefs).toContain('/free-check')
  })

  it('moves the total as services are chosen', async () => {
    await dom.mount(<SiteHome />, sessionAs('brand_admin'))
    // SEO, GEO, 2 platforms, AI credit: 24,000 plus 4,320 tax
    expect(dom.text()).toContain('₹28,320')
    const aeo = dom.host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]
    expect(aeo).toBeDefined()
    aeo?.click()
    await dom.settle()
    expect(dom.text()).toContain('₹33,040')
  })

  it('stops every agent with Stop everything, and starts them again', async () => {
    await dom.mount(<SiteHome />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Waiting for you')
    await dom.click('Stop everything')
    expect(dom.text()).toContain('Nothing more is charged and nothing renews')
    expect(dom.host.querySelectorAll('[data-s=stopped]').length).toBe(6)
    await dom.click('Start again')
    expect(dom.host.querySelectorAll('[data-s=stopped]').length).toBe(0)
  })

  it('asks for a website before checking, then goes to the free check', async () => {
    await dom.mount(<SiteHome />, sessionAs('brand_admin'))
    await dom.submit('Check my website free')
    expect(pushed).toEqual([])
    expect(dom.field('check-site')?.getAttribute('placeholder')).toBe('Type your website address')
    dom.type('check-site', 'greenleaf.example')
    await dom.submit('Check my website free')
    expect(pushed).toEqual(['/free-check'])
  })

  it('writes no style attribute into the page the server sends', () => {
    expect(renderToStaticMarkup(<SiteHome />)).not.toMatch(/\sstyle=/)
  })
})
