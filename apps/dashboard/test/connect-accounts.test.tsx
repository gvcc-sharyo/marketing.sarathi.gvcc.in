// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConnectAccounts } from '../src/screens/ConnectAccounts'
import { Dom, brandId, sessionAs } from './dom-support'

const base = `/api/v1/brands/${brandId}/accounts`
interface Link {
  mode: 'gvcc' | 'own'
  handle: string | null
  url: string | null
  adAccount: string | null
  addedAt: string
}
interface P {
  platform: string
  organic: boolean
  paid: boolean
  adCapInr: number | null
  link: Link | null
}
const reply = (): { platforms: P[] } => ({
  platforms: [
    { platform: 'meta', organic: true, paid: true, adCapInr: 20000, link: null },
    { platform: 'linkedin', organic: true, paid: false, adCapInr: null, link: null },
  ],
})
const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

describe('the connect accounts screen', () => {
  it('lists each bought platform with its state, the ad cap from the order, and what comes later', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.host.querySelector('h1')?.textContent).toBe('Connect your accounts')
    expect(dom.text()).toContain('Instagram and Facebook (Meta)')
    expect(dom.text()).toContain('LinkedIn')
    expect(dom.text()).toContain('Not chosen')
    expect((dom.host.querySelector('#cap-meta') as HTMLInputElement).value).toBe('20000')
    expect(dom.text()).toContain('Google Search Console')
    expect(dom.text()).toContain('Coming later')
    expect(dom.text()).toContain('We never ask for your password')
  })

  it('adds the details of a platform and shows them', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Use my own account', 1)
    dom.type('h-linkedin', 'Greenleaf Organics')
    dom.replies.push({ status: 200, body: { platform: 'linkedin' } })
    const added = {
      mode: 'own' as const,
      handle: 'Greenleaf Organics',
      url: null,
      adAccount: null,
      addedAt: '2026-12-17T10:00:00Z',
    }
    dom.replies.push({
      status: 200,
      body: {
        platforms: reply().platforms.map((p) => (p.platform === 'linkedin' ? { ...p, link: added } : p)),
      },
    })
    await dom.submit('Save details')
    expect(dom.writes()).toEqual([
      {
        url: `${base}/linkedin`,
        method: 'PUT',
        body: { mode: 'own', handle: 'Greenleaf Organics', url: null, adAccount: null },
      },
    ])
    expect(dom.text()).toContain('Your account')
    expect(dom.text()).toContain('Greenleaf Organics')
  })

  it('asks for the ad account only where ads were bought', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Use my own account', 0)
    expect(dom.field('a-meta')).not.toBeNull()
    await dom.click('Cancel')
    await dom.click('Use my own account', 1)
    expect(dom.field('a-linkedin')).toBeNull()
  })

  it('says why in plain words when the details are refused, and keeps the form', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Use my own account', 1)
    dom.type('h-linkedin', 'x')
    dom.replies.push({ status: 400, body: { error: { code: 'invalid_request', message: 'x', details: [] } } })
    await dom.submit('Save details')
    expect(dom.host.querySelector('[role=alert]')?.textContent).toContain(
      'the address must start with https://',
    )
    expect(dom.field('h-linkedin')).not.toBeNull()
  })

  it('shows a viewer the list without buttons to change it, and an empty order a way to the shop', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('viewer'))
    expect(dom.buttons('Use my own account')).toHaveLength(0)
    expect(dom.buttons('Use GVCC’s account')).toHaveLength(0)
    dom.stop()
    dom.start()
    dom.replies.push({ status: 200, body: { platforms: [] } })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('nothing to connect')
    expect(dom.text()).toContain('Choose services')
  })

  it('picks GVCC’s account for one platform with a single tap', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    const chosen = {
      mode: 'gvcc' as const,
      handle: null,
      url: null,
      adAccount: null,
      addedAt: '2026-12-17T10:00:00Z',
    }
    dom.replies.push({ status: 200, body: { platform: 'meta' } })
    dom.replies.push({
      status: 200,
      body: { platforms: reply().platforms.map((p) => (p.platform === 'meta' ? { ...p, link: chosen } : p)) },
    })
    await dom.click('Use GVCC’s account', 0)
    expect(dom.writes()).toEqual([{ url: `${base}/meta`, method: 'PUT', body: { mode: 'gvcc' } }])
    expect(dom.text()).toContain('GVCC account')
    expect(dom.text()).toContain('nothing to set up')
    expect(dom.text()).toContain('Ads run from GVCC’s ad account')
  })

  it('changes the monthly ad cap, and shows the new one', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    dom.type('cap-meta', '12,000')
    await dom.settle()
    dom.replies.push({ status: 200, body: { platform: 'meta' } })
    dom.replies.push({
      status: 200,
      body: {
        platforms: reply().platforms.map((p) => (p.platform === 'meta' ? { ...p, adCapInr: 12000 } : p)),
      },
    })
    await dom.click('Save cap')
    expect(dom.writes()).toEqual([{ url: `${base}/meta/cap`, method: 'PUT', body: { adCapInr: 12000 } }])
    expect((dom.host.querySelector('#cap-meta') as HTMLInputElement).value).toBe('12000')
  })

  it('shows the cap without a field to a viewer', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('viewer'))
    expect(dom.host.querySelector('#cap-meta')).toBeNull()
    expect(dom.text()).toContain('Monthly cap ₹20,000')
  })

  it('picks GVCC’s accounts for every platform not yet chosen with one button', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    const chosen = {
      mode: 'gvcc' as const,
      handle: null,
      url: null,
      adAccount: null,
      addedAt: '2026-12-17T10:00:00Z',
    }
    dom.replies.push({ status: 200, body: { platform: 'meta' } })
    dom.replies.push({ status: 200, body: { platform: 'linkedin' } })
    dom.replies.push({
      status: 200,
      body: { platforms: reply().platforms.map((p) => ({ ...p, link: chosen })) },
    })
    await dom.click('Use GVCC’s accounts for all')
    expect(dom.writes().map((w) => w.url)).toEqual([`${base}/meta`, `${base}/linkedin`])
    expect(dom.buttons('Use GVCC’s accounts for all')).toHaveLength(0)
  })

  it('lists a platform that was not bought as not in the plan, with a way to add it from the shop', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Google and YouTube')
    expect(dom.text()).toContain('Not in your plan')
    const add = [...dom.host.querySelectorAll('a')].find((a) => a.textContent === 'Add')
    expect(add?.getAttribute('href')).toBe(`/b/${brandId}/order`)
    // Continue is the next step of the setup walk.
    const next = [...dom.host.querySelectorAll('a')].find((a) => a.textContent === 'Continue')
    expect(next?.getAttribute('href')).toBe(`/b/${brandId}/content?setup=1`)
  })
})
