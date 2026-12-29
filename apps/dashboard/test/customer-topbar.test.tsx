// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { TopBar } from '../src/frame/TopBar'
import { AppBar } from '../src/frame/AppBar'
import { landingBrand } from '../src/frame/gating'
import { pageTitleFor } from '../src/frame/page-title'
import { SideMenu } from '../src/frame/SideMenu'
import { Dom, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

describe('the page name after the business', () => {
  it('uses the menu’s words, and a more exact name for a post and for top-up', () => {
    expect(pageTitleFor('/b/b1')).toBe('Home')
    expect(pageTitleFor('/b/b1/inbox')).toBe('Approvals')
    expect(pageTitleFor('/b/b1/reports')).toBe('Reports')
    expect(pageTitleFor('/b/b1/accounts')).toBe('Connected accounts')
    expect(pageTitleFor('/b/b1/inbox/abc')).toBe('Approvals / Review')
    expect(pageTitleFor('/b/b1/spending/top-up')).toBe('Spending / Top up AI credit')
    expect(pageTitleFor('/b/b1/something-new')).toBe('Something new')
    expect(pageTitleFor('/b/b1/settings')).toBe('Settings')
    expect(pageTitleFor('/b/b1/settings/safety')).toBe('Settings / Kill switch and shadow mode')
    expect(pageTitleFor('/b/b1/settings/audit')).toBe('Settings / Audit log')
    expect(pageTitleFor('/b/b1/settings/approvals')).toBe('Settings / Approval settings')
    expect(pageTitleFor('/b/b1/settings/users')).toBe('Users and roles')
    expect(pageTitleFor('/b/b1/order/questionnaire')).toBe('Questionnaire')
    expect(pageTitleFor('/b/b1/reports/month')).toBe('Reports / Monthly report')
    expect(pageTitleFor('/b/b1/reports/7a1b')).toBe('Reports / Website report')
  })
})

describe('the customer’s top bar', () => {
  const bar = (waiting: number, onSignOut = () => {}) => (
    <TopBar
      brandId="b1"
      brandName="Acme Cafe"
      userName="Meera"
      canStop
      selfServe
      pageTitle="Approvals"
      waiting={waiting}
      onSignOut={onSignOut}
    />
  )

  it('reads "Business / Page", with Stop all, Help and a bell', () => {
    const html = renderToStaticMarkup(bar(0))
    expect(html).toContain('<b>Acme Cafe</b>')
    expect(html).toContain('/ Approvals')
    expect(html).toContain('Stop all')
    expect(html).toContain('>Help<')
    expect(html).toContain('aria-label="Notifications: nothing new"')
    expect(html).not.toContain('class="pip"')
    expect(html).not.toContain('Marketing platform')
  })

  it('shows how many posts wait on the bell, and the bell opens Approvals', () => {
    const html = renderToStaticMarkup(bar(3))
    expect(html).toContain('<span class="pip">3</span>')
    expect(html).toContain('href="/b/b1/inbox"')
    expect(html).toContain('3 waiting for you')
  })

  it('opens Help in plain words, and closes it again', async () => {
    await dom.mount(bar(0), sessionAs('brand_admin'))
    const drawer = () => dom.host.querySelector('.drawer')
    expect(drawer()?.classList.contains('open')).toBe(false)
    await dom.click('Help')
    expect(drawer()?.classList.contains('open')).toBe(true)
    expect(dom.text()).toContain('How this works')
    expect(dom.text()).toContain('Nothing is posted, bought or made with AI money until you say yes')
    await dom.click('Close')
    expect(drawer()?.classList.contains('open')).toBe(false)
  })

  it('puts Account and Sign out under the person’s name', async () => {
    const out = vi.fn()
    await dom.mount(bar(0, out), sessionAs('brand_admin'))
    expect(dom.host.querySelector('[role="menu"]')).toBeNull()
    await dom.click('MMeera▾')
    expect(dom.host.querySelector('a[href="/b/b1/account"]')).not.toBeNull()
    await dom.click('Sign out')
    expect(out).toHaveBeenCalled()
  })

  it('leaves the staff bar as it was', () => {
    const html = renderToStaticMarkup(
      <TopBar brandId="b1" brandName="Aztek" userName="Sam" canStop onSignOut={() => {}} />,
    )
    expect(html).toContain('Marketing platform')
    expect(html).not.toContain('>Help<')
  })
})

describe('the bar outside a business', () => {
  const html = (label?: string) =>
    renderToStaticMarkup(
      <AppBar
        userName="Meera"
        overdue={null}
        stopHref="/b/b1/agents#stop"
        stopLabel={label}
        onSignOut={() => {}}
      />,
    )
  it('says Stop all for a customer and Stop for staff', () => {
    expect(html('Stop all')).toContain('Stop all')
    expect(html()).toMatch(/>Stop</)
  })
})

describe('closed businesses', () => {
  it('are not where the owner lands', () => {
    const brands = [
      { id: 'a', status: 'closed' },
      { id: 'b', status: 'onboarding' },
    ]
    expect(landingBrand(brands, null)).toBe('b')
    expect(landingBrand(brands, 'a')).toBe('b')
    expect(landingBrand([{ id: 'a', status: 'closed' }], null)).toBeNull()
  })
})

describe('the menu shows where you are', () => {
  const lit = async (current: string) => {
    await dom.mount(<SideMenu brandId="b1" role="owner" current={current} />, sessionAs('owner'))
    const found = [...dom.host.querySelectorAll('[aria-current="page"]')].map((a) => a.getAttribute('href'))
    dom.stop()
    dom.start()
    return found
  }

  it('lights the entry a page sits under, and Home only on Home', async () => {
    expect(await lit('/b/b1')).toEqual(['/b/b1'])
    expect(await lit('/b/b1/settings/audit')).toEqual(['/b/b1/settings'])
    expect(await lit('/b/b1/inbox/some-post')).toEqual(['/b/b1/inbox'])
    expect(await lit('/b/b1/nowhere')).toEqual([])
  })
})
