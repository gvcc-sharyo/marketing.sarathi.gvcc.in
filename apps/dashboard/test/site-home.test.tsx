// @vitest-environment happy-dom
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SiteHome } from '../src/screens/site/SiteHome'
import { inr, orderLines } from '../src/screens/site/site-data'
import { Dom, failure, sessionAs } from './dom-support'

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
      'See what a website check shows before you pay.',
      'A named team, each with one job.',
      'Your content, or made for you. Your choice.',
      'Questions people ask before they buy.',
      'Start with a sample report.',
    ])
    const hrefs = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toContain('/sign-in')
    expect(hrefs).toContain('/sign-up')
    expect(hrefs).toContain('/free-check')
  })

  it('says which names are made up, and no longer calls its prices samples', async () => {
    await dom.mount(<SiteHome />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Greenleaf Organics, and the figures shown for it, are made-up examples.')
    expect(dom.text()).not.toMatch(/design preview|prices on this page are samples|prices and numbers/i)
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
    expect(dom.text()).toContain('Nothing more is charged.')
    expect(dom.text()).not.toMatch(/renew/i)
    expect(dom.host.querySelectorAll('[data-s=stopped]').length).toBe(6)
    await dom.click('Start again')
    expect(dom.host.querySelectorAll('[data-s=stopped]').length).toBe(0)
  })

  it('promises only what the product does', async () => {
    await dom.mount(<SiteHome />, sessionAs('brand_admin'))
    const said = dom.text()
    // checks are monthly, posts are posted by hand, videos and the live free check are not open yet
    expect(said).not.toMatch(/weekly|every week|each week|this week|keyword|article|Canva|Runway|Higgsfield/i)
    expect(said).not.toMatch(
      /publishes it|publishing|two minutes|Check my website free|Start with the free check/i,
    )
    expect(said).toContain('You approve each one and post it yourself.')
    expect(said).toContain('Video making is not open yet.')
    expect(said).toContain('The free live check opens soon.')
    expect(dom.field('check-site')).toBeNull()
  })

  it('writes no style attribute into the page the server sends', () => {
    expect(renderToStaticMarkup(<SiteHome />)).not.toMatch(/\sstyle=/)
  })
})

describe('signing in from the homepage', () => {
  const openDialog = async () => {
    const link = [...dom.host.querySelectorAll('a')].find((a) => a.getAttribute('href') === '/sign-in')
    expect(link).toBeDefined()
    act(() => link!.click())
    await dom.settle()
  }
  const signedIn = { status: 200, body: sessionAs('brand_admin') }
  // A sign-in first asks whether a session already holds a request token: nobody does yet.
  const noSession = { status: 401, body: {} }

  it('opens a dialog over the page instead of going to another page', async () => {
    await dom.mount(<SiteHome />, sessionAs('brand_admin'))
    expect(dom.host.querySelector('[role=dialog]')).toBeNull()
    await openDialog()
    const dialog = dom.host.querySelector('[role=dialog]')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(dialog?.textContent).toContain('Sign in')
    expect(pushed).toEqual([])
    // the first field has the focus, and Escape closes it
    expect(document.activeElement?.id).toBe('email')
    act(() => {
      dialog!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await dom.settle()
    expect(dom.host.querySelector('[role=dialog]')).toBeNull()
  })

  it('shows the wrong-password message in the dialog and stays on the page', async () => {
    await dom.mount(<SiteHome />, sessionAs('brand_admin'))
    await openDialog()
    dom.replies.push(noSession, {
      status: 401,
      body: { message: 'Invalid email or password', code: 'INVALID_EMAIL_OR_PASSWORD' },
    })
    dom.type('email', 'me@example.test')
    dom.type('pw', 'wrong')
    await dom.submit('Sign in')
    expect(dom.host.querySelector('[role=alert]')?.textContent).toBe('The email or password is not right.')
    expect(dom.host.querySelector('[role=dialog]')).not.toBeNull()
    expect(pushed).toEqual([])
  })

  it('tells the front page when the password is enough (a viewer), without any navigation', async () => {
    const done = vi.fn()
    await dom.mount(<SiteHome onSignedIn={done} />, sessionAs('viewer'))
    await openDialog()
    dom.replies.push(noSession, { status: 200, body: {} }, signedIn)
    dom.type('email', 'me@example.test')
    dom.type('pw', 'a-password')
    await dom.submit('Sign in')
    expect(dom.writes()[0]?.url).toBe('/api/auth/sign-in/email')
    expect(done).toHaveBeenCalledTimes(1)
    expect(pushed).toEqual([])
  })

  it('asks for the 6-digit code in the same dialog, then finishes', async () => {
    const done = vi.fn()
    await dom.mount(<SiteHome onSignedIn={done} />, sessionAs('brand_admin'))
    await openDialog()
    dom.replies.push(noSession, { status: 200, body: { twoFactorRedirect: true } })
    dom.type('email', 'me@example.test')
    dom.type('pw', 'a-password')
    await dom.submit('Sign in')
    expect(dom.host.querySelector('[role=dialog]')?.textContent).toContain('Enter your code')
    expect(done).not.toHaveBeenCalled()
    dom.replies.push(noSession, { status: 200, body: {} }, signedIn)
    dom.type('code', '123456')
    await dom.submit('Verify')
    expect(dom.writes()[1]?.url).toBe('/api/auth/two-factor/verify-totp')
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('sends someone who still has to set up the second factor to the enrolment page', async () => {
    await dom.mount(<SiteHome onSignedIn={vi.fn()} />, sessionAs('brand_admin'))
    await openDialog()
    dom.replies.push(
      noSession,
      { status: 200, body: {} },
      { status: 200, body: { ...sessionAs('brand_admin'), enrolmentRequired: true } },
    )
    dom.type('email', 'me@example.test')
    dom.type('pw', 'a-password')
    await dom.submit('Sign in')
    expect(pushed).toEqual(['/enrol'])
  })

  it('keeps a plain link to the sign-in page for anyone the dialog cannot help', () => {
    expect(renderToStaticMarkup(<SiteHome />)).toContain('href="/sign-in"')
    void failure
  })
})

describe('what the public site sells', () => {
  it('offers posts on social platforms, and no paid ads while they are not on sale', () => {
    // It may say ads are not sold yet, and answer the question about them; nothing else offers them.
    const html = renderToStaticMarkup(<SiteHome />)
      .replaceAll('Paid ads are not on sale yet.', '')
      .replaceAll('Can you run paid ads for me?', '')
      .replaceAll('Paid ads will be sold once the platform can run them.', '')
    expect(html).toContain('Posts on social platforms')
    expect(html).not.toMatch(/paid campaigns|paid ads|ad cap|ad spend|and ads\b|ads, or both|Ads, paid/i)
    expect(html).not.toContain('Search and YouTube')
  })
})
