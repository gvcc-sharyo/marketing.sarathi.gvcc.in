// @vitest-environment happy-dom
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BusinessPicker, initialsOf } from '../src/frame/BusinessPicker'
import { SideMenu } from '../src/frame/SideMenu'
import { Dom, sessionAs } from './dom-support'

const dom = new Dom()
// The picker's buttons hold a mark and a name, so they are found by the words they contain.
const press = async (words: string) => {
  const target = [...dom.host.querySelectorAll('button')].find((b) => b.textContent?.includes(words))
  if (!target) throw new Error(`no button with "${words}" in: ${dom.text()}`)
  act(() => target.click())
  await dom.settle()
}
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const brands = [
  { id: 'b1', name: 'Greenleaf Organics', slug: 'g', status: 'active', role: 'brand_admin', selfServe: true },
  { id: 'b2', name: 'Greenleaf Café', slug: 'c', status: 'active', role: 'brand_admin', selfServe: true },
]

describe('the side menu in the final design', () => {
  it('puts the customer menu under four headings, each entry with an icon', () => {
    const html = renderToStaticMarkup(<SideMenu brandId="b1" role="brand_admin" selfServe />)
    const headings = [...html.matchAll(/class="grp"[^>]*>([^<]+)</g)].map((m) => m[1])
    expect(headings).toEqual(['Overview', 'Your work', 'Watch and control', 'Results'])
    const links = html.match(/<a [^>]*>/g) ?? []
    expect(links).toHaveLength(13)
    expect((html.match(/<svg/g) ?? []).length).toBeGreaterThanOrEqual(12)
    expect(html).toContain('Sarathi')
    // The logo takes you back to Home.
    expect(html).toMatch(/<a class="logo" aria-label="Sarathi, back to Home" href="\/b\/b1"/)
  })

  it('shows the staff menu without headings, with icons', () => {
    const html = renderToStaticMarkup(<SideMenu brandId="b1" role="owner" />)
    expect(html).not.toContain('class="grp"')
    expect((html.match(/<svg/g) ?? []).length).toBeGreaterThan(8)
  })

  it('shows who is signed in at the foot, and the picker where one is given', () => {
    const html = renderToStaticMarkup(
      <SideMenu
        brandId="b1"
        role="brand_admin"
        selfServe
        foot={{ name: 'Meera', role: 'Customer' }}
        picker={<div id="pick">picker</div>}
      />,
    )
    expect(html).toContain('Meera')
    expect(html).toContain('Customer')
    expect(html).toContain('id="pick"')
  })
})

describe('the business picker', () => {
  it('is a plain label for a person with one business', () => {
    const html = renderToStaticMarkup(
      <BusinessPicker currentId="b1" currentName="Greenleaf Organics" brands={null} label="Your business" />,
    )
    expect(html).toContain('Greenleaf Organics')
    expect(html).toContain('Your business')
    expect(html).toContain('>GO<')
    expect(html).not.toContain('<button')
  })

  it('opens a list, marks the current one, and switches to another or to all', async () => {
    const picked: Array<string | null> = []
    await dom.mount(
      <BusinessPicker
        currentId="b1"
        currentName="Greenleaf Organics"
        brands={brands}
        label="Your business"
        allLabel="All businesses"
        onSwitch={(t) => picked.push(t)}
      />,
      sessionAs('brand_admin'),
    )
    expect(dom.text()).not.toContain('Greenleaf Café')
    await press('Greenleaf Organics')
    expect(dom.text()).toContain('Greenleaf Café')
    expect(dom.host.querySelector('[aria-current="true"]')?.textContent).toContain('Greenleaf Organics')
    await press('Greenleaf Café')
    expect(picked).toEqual(['b2'])
    await press('Greenleaf Organics')
    await press('All businesses')
    expect(picked).toEqual(['b2', null])
  })

  it('gives the platform owner the two things they start from, and no page of all brands', async () => {
    const chosen: string[] = []
    await dom.mount(
      <BusinessPicker
        currentId="b1"
        currentName="Greenleaf Organics"
        brands={brands}
        label="Brand"
        allLabel={null}
        actions={[
          { label: 'Add a customer business', onChoose: () => chosen.push('add') },
          { label: 'Check a website', onChoose: () => chosen.push('check') },
        ]}
        onSwitch={() => {}}
      />,
      sessionAs('owner'),
    )
    await press('Greenleaf Organics')
    expect(dom.text()).not.toContain('All brands')
    await press('Check a website')
    expect(chosen).toEqual(['check'])
  })

  it('takes its initials from the first two words', () => {
    expect(initialsOf('Greenleaf Organics')).toBe('GO')
    expect(initialsOf('11oils')).toBe('1')
    expect(initialsOf('  meera   pickles  shop')).toBe('MP')
    expect(initialsOf('')).toBe('?')
  })
})
void vi
