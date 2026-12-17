// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConnectAccounts } from '../src/screens/ConnectAccounts'
import { Dom, brandId, sessionAs } from './dom-support'

const base = `/api/v1/brands/${brandId}/accounts`
interface Link {
  handle: string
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
    expect(dom.text()).toContain('Not added')
    expect(dom.text()).toContain('₹20,000')
    expect(dom.text()).toContain('Google Search Console')
    expect(dom.text()).toContain('Coming later')
    expect(dom.text()).toContain('We never ask for your password')
  })

  it('adds the details of a platform and shows them', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Add details', 1)
    dom.type('h-linkedin', 'Greenleaf Organics')
    dom.replies.push({ status: 200, body: { platform: 'linkedin' } })
    const added = { handle: 'Greenleaf Organics', url: null, adAccount: null, addedAt: '2026-12-17T10:00:00Z' }
    dom.replies.push({
      status: 200,
      body: { platforms: reply().platforms.map((p) => (p.platform === 'linkedin' ? { ...p, link: added } : p)) },
    })
    await dom.submit('Save details')
    expect(dom.writes()).toEqual([
      { url: `${base}/linkedin`, method: 'PUT', body: { handle: 'Greenleaf Organics', url: null, adAccount: null } },
    ])
    expect(dom.text()).toContain('Details added')
    expect(dom.text()).toContain('Greenleaf Organics')
  })

  it('asks for the ad account only where ads were bought', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Add details', 0)
    expect(dom.field('a-meta')).not.toBeNull()
    await dom.click('Cancel')
    await dom.click('Add details', 1)
    expect(dom.field('a-linkedin')).toBeNull()
  })

  it('says why in plain words when the details are refused, and keeps the form', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Add details', 1)
    dom.type('h-linkedin', 'x')
    dom.replies.push({ status: 400, body: { error: { code: 'invalid_request', message: 'x', details: [] } } })
    await dom.submit('Save details')
    expect(dom.host.querySelector('[role=alert]')?.textContent).toContain('the address must start with https://')
    expect(dom.field('h-linkedin')).not.toBeNull()
  })

  it('shows a viewer the list without buttons to change it, and an empty order a way to the shop', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('viewer'))
    expect(dom.buttons('Add details')).toHaveLength(0)
    dom.stop()
    dom.start()
    dom.replies.push({ status: 200, body: { platforms: [] } })
    await dom.mount(<ConnectAccounts brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('nothing to connect')
    expect(dom.text()).toContain('Choose services')
  })
})
