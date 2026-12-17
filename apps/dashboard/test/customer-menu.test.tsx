import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { BrandSwitcher } from '../src/frame/BrandSwitcher'
import { SideMenu, menuFor } from '../src/frame/SideMenu'
import { switcherBrands } from '../src/frame/gating'
import { StopButton } from '../src/frame/StopButton'

const entries = (role: Parameters<typeof menuFor>[0], selfServe: boolean) =>
  menuFor(role, 'customer', selfServe).map((e) => [e.label, e.path('b1')])

describe('the customer menu', () => {
  it('gives a customer (brand admin of a self-serve business) the eight customer screens', () => {
    expect(entries('brand_admin', true)).toEqual([
      ['Home', '/b/b1'],
      ['Approvals', '/b/b1/inbox'],
      ['Calendar', '/b/b1/calendar'],
      ['Content', '/b/b1/content'],
      ['Agents', '/b/b1/agents'],
      ['Spending', '/b/b1/spending'],
      ['Reports', '/b/b1/search'],
      ['Account', '/b/b1/account'],
    ])
  })

  it('gives a customer’s approver and viewer only what they may use', () => {
    expect(entries('approver', true).map(([l]) => l)).toEqual([
      'Home',
      'Approvals',
      'Calendar',
      'Content',
      'Reports',
    ])
    expect(entries('viewer', true).map(([l]) => l)).toEqual(['Home', 'Calendar', 'Content', 'Reports'])
  })

  it('leaves staff-run brands and the platform owner with today’s menu', () => {
    expect(menuFor('brand_admin').map((e) => e.label)).toContain('Approval inbox')
    expect(menuFor('brand_admin', 'customer', false).map((e) => e.label)).toContain('Settings')
    expect(menuFor('owner', 'customer', true).map((e) => e.label)).toContain('Onboarding')
  })

  it('renders the customer menu with the current screen marked', () => {
    const html = renderToStaticMarkup(
      <SideMenu brandId="b1" role="brand_admin" selfServe current="/b/b1/spending" />,
    )
    expect(html).toContain('href="/b/b1/spending"')
    expect(html).toContain('aria-current="page"')
    expect(html).not.toContain('Alerts and incidents')
  })
})

describe('who gets the business switcher', () => {
  const brands = [
    {
      id: 'b1',
      name: 'Greenleaf Organics',
      slug: 'g',
      status: 'active',
      role: 'brand_admin',
      selfServe: true,
    },
    { id: 'b2', name: 'Greenleaf Café', slug: 'c', status: 'active', role: 'brand_admin', selfServe: true },
  ]
  const memberOf = (n: number) => ({
    platformOwner: false,
    memberships: Array.from({ length: n }, (_, i) => ({
      brandId: `b${i + 1}`,
      role: 'brand_admin' as const,
    })),
  })
  it('gives the list to anyone with two or more businesses, and to the owner, not to a one-business person', () => {
    expect(switcherBrands(memberOf(2), brands)).toEqual(brands)
    expect(switcherBrands(memberOf(1), brands)).toBeNull()
    expect(switcherBrands({ platformOwner: true, memberships: [] }, brands)).toEqual(brands)
  })

  it('names its "all" choice for what the person has', () => {
    const html = renderToStaticMarkup(
      <BrandSwitcher
        currentId="b1"
        brands={brands}
        onSwitch={() => {}}
        allLabel="All businesses"
        label="Business"
      />,
    )
    expect(html).toContain('All businesses')
    expect(html).toContain('Greenleaf Café')
    expect(html).toMatch(/<select[^>]*aria-label="Business"/)
  })
})

describe('the stop button for a customer', () => {
  it('says Stop all and goes to the Agents screen, where stopping is confirmed', () => {
    const html = renderToStaticMarkup(<StopButton brandId="b1" canStop selfServe />)
    expect(html).toContain('Stop all')
    expect(html).toContain('href="/b/b1/agents#stop"')
  })
})
