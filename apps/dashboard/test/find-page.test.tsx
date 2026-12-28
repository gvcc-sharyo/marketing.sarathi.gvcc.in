// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FindPage, matchPages, NO_MATCH } from '../src/frame/FindPage'
import { menuFor, type MenuRole } from '../src/frame/SideMenu'
import { TopBar } from '../src/frame/TopBar'
import { Dom, sessionAs } from './dom-support'

const pushed: string[] = []
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (to: string) => pushed.push(to), replace: () => {} }),
  usePathname: () => '/b/b1',
}))

const dom = new Dom()
beforeEach(() => {
  pushed.length = 0
  dom.start()
})
afterEach(() => dom.stop())

// The pages the customer's own menu shows this role, as the top bar gets them.
const pagesFor = (role: MenuRole) =>
  menuFor(role, 'customer', true).map((entry) => ({ label: entry.label, href: entry.path('b1') }))

const box = () => dom.host.querySelector<HTMLInputElement>('input[role="combobox"]')!
const options = () => [...dom.host.querySelectorAll('[role="option"]')].map((o) => o.textContent)
const key = (name: string) =>
  act(() => {
    box().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
  })
const typeInBox = (value: string) => {
  box().id = 'find'
  dom.type('find', value)
}

describe('find a page', () => {
  it('matches page names only, whatever the case', () => {
    const pages = pagesFor('brand_admin')
    expect(matchPages(pages, 'IDEAS').map((p) => p.label)).toEqual(['Ideas and scripts'])
    expect(matchPages(pages, '  spend ').map((p) => p.href)).toEqual(['/b/b1/spending'])
    expect(matchPages(pages, 'zzz')).toEqual([])
    expect(matchPages(pages, '')).toHaveLength(pages.length)
  })

  it('offers only the pages this person’s menu shows', () => {
    const approver = pagesFor('approver').map((p) => p.label)
    expect(approver).toContain('Approvals')
    expect(approver).toContain('Ideas and scripts')
    expect(approver).not.toContain('Spending')
    expect(approver).not.toContain('Account')
    expect(pagesFor('brand_admin').map((p) => p.label)).toEqual(
      expect.arrayContaining(['Home', 'Approvals', 'Content', 'Calendar', 'Agents', 'Campaigns', 'Spending']),
    )
  })

  it('goes to the page typed on Enter, and clears the box', async () => {
    await dom.mount(<FindPage pages={pagesFor('brand_admin')} />, sessionAs('brand_admin'))
    expect(dom.host.querySelector('[role="listbox"]')).toBeNull()
    typeInBox('calen')
    expect(options()).toEqual(['Calendar'])
    key('Enter')
    expect(pushed).toEqual(['/b/b1/calendar'])
    expect(box().value).toBe('')
    expect(dom.host.querySelector('[role="listbox"]')).toBeNull()
  })

  it('moves with the arrow keys, round the ends', async () => {
    await dom.mount(<FindPage pages={pagesFor('brand_admin')} />, sessionAs('brand_admin'))
    typeInBox('c')
    const found = options()
    expect(found.length).toBeGreaterThan(2)
    const selected = () => dom.host.querySelector('[aria-selected="true"]')?.textContent
    expect(selected()).toBe(found[0])
    key('ArrowDown')
    expect(selected()).toBe(found[1])
    key('ArrowUp')
    key('ArrowUp')
    expect(selected()).toBe(found[found.length - 1])
    expect(box().getAttribute('aria-activedescendant')).toBe(
      dom.host.querySelector('[aria-selected="true"]')?.id,
    )
    key('Enter')
    expect(pushed).toHaveLength(1)
  })

  it('goes to a page that is clicked', async () => {
    await dom.mount(<FindPage pages={pagesFor('brand_admin')} />, sessionAs('brand_admin'))
    typeInBox('a')
    const approvals = [...dom.host.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (o) => o.textContent === 'Approvals',
    )!
    act(() => approvals.click())
    expect(pushed).toEqual(['/b/b1/inbox'])
  })

  it('says plainly when no page matches, and Enter then goes nowhere', async () => {
    await dom.mount(<FindPage pages={pagesFor('brand_admin')} />, sessionAs('brand_admin'))
    typeInBox('invoices')
    expect(dom.text()).toContain(NO_MATCH)
    expect(options()).toEqual([])
    key('Enter')
    expect(pushed).toEqual([])
  })

  it('closes on Escape, and a second Escape clears what was typed', async () => {
    await dom.mount(<FindPage pages={pagesFor('brand_admin')} />, sessionAs('brand_admin'))
    typeInBox('home')
    expect(box().getAttribute('aria-expanded')).toBe('true')
    key('Escape')
    expect(dom.host.querySelector('[role="listbox"]')).toBeNull()
    expect(box().value).toBe('home')
    key('Escape')
    expect(box().value).toBe('')
    key('ArrowDown')
    expect(options()).toHaveLength(pagesFor('brand_admin').length)
  })

  it('sits in the customer’s top bar, and not in the staff bar', async () => {
    await dom.mount(
      <TopBar
        brandId="b1"
        brandName="Acme Cafe"
        userName="Meera"
        canStop
        selfServe
        pages={pagesFor('brand_admin')}
        onSignOut={() => {}}
      />,
      sessionAs('brand_admin'),
    )
    expect(dom.host.querySelector('input[aria-label="Find a page"]')).not.toBeNull()
    dom.stop()
    dom.start()
    await dom.mount(
      <TopBar
        brandId="b1"
        brandName="Aztek"
        userName="Sam"
        canStop
        pages={pagesFor('brand_admin')}
        onSignOut={() => {}}
      />,
      sessionAs('owner'),
    )
    expect(dom.host.querySelector('input[aria-label="Find a page"]')).toBeNull()
  })
})
