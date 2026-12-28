// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrandActions } from '../src/screens/AllBrands'
import { Dom, sessionAs } from './dom-support'

const id = '11111111-1111-4111-8111-111111111111'
const brand = (status: string) => ({ id, name: 'Test Shop', slug: 'test-shop', status })
const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

describe('what the platform owner may do with a business', () => {
  it('offers Close and Hand over for a business that is not active, and asks once before closing', async () => {
    const changed = vi.fn(async () => {})
    await dom.mount(<BrandActions brand={brand('onboarding')} onChanged={changed} />, sessionAs('owner'))
    expect(dom.buttons('Close')).toHaveLength(1)
    await dom.click('Close')
    expect(dom.text()).toContain('Its orders, invoices and history are kept')
    expect(dom.writes()).toEqual([])
    dom.replies.push({ status: 200, body: { id, status: 'closed' } })
    await dom.click('Yes, close it')
    expect(dom.writes()).toEqual([{ url: `/api/v1/brands/${id}/close`, method: 'POST', body: undefined }])
    expect(changed).toHaveBeenCalled()
    expect(dom.text()).toContain('Closed.')
  })

  it('pauses an active business and makes a paused one active, in one tap each', async () => {
    await dom.mount(<BrandActions brand={brand('active')} onChanged={async () => {}} />, sessionAs('owner'))
    expect(dom.buttons('Make active')).toHaveLength(0)
    dom.replies.push({ status: 200, body: { id, status: 'paused' } })
    await dom.click('Pause')
    expect(dom.writes()[0]).toMatchObject({ url: `/api/v1/brands/${id}/pause`, method: 'POST' })
    expect(dom.text()).toContain('Paused.')
  })

  it('offers Make active for a paused business', async () => {
    await dom.mount(<BrandActions brand={brand('paused')} onChanged={async () => {}} />, sessionAs('owner'))
    expect(dom.buttons('Pause')).toHaveLength(0)
    dom.replies.push({ status: 200, body: { id, status: 'active' } })
    await dom.click('Make active')
    expect(dom.writes()[0]).toMatchObject({ url: `/api/v1/brands/${id}/activate`, method: 'POST' })
  })

  it('does not offer Close for an active business', async () => {
    await dom.mount(<BrandActions brand={brand('active')} onChanged={async () => {}} />, sessionAs('owner'))
    expect(dom.buttons('Close')).toHaveLength(0)
    expect(dom.buttons('Hand over')).toHaveLength(1)
  })

  it('keeps Close and Hand over under More, away from Pause', async () => {
    await dom.mount(
      <BrandActions brand={brand('onboarding')} onChanged={async () => {}} />,
      sessionAs('owner'),
    )
    const more = dom.host.querySelector('details')!
    expect(more.querySelector('summary')?.textContent).toBe('More')
    expect(more.hasAttribute('open')).toBe(false)
    const inside = [...more.querySelectorAll('button')].map((b) => b.textContent)
    expect(inside).toEqual(['Close', 'Hand over'])
    expect(more.contains(dom.button('Pause'))).toBe(false)
  })

  it('opens a closed business again with one tap', async () => {
    await dom.mount(<BrandActions brand={brand('closed')} onChanged={async () => {}} />, sessionAs('owner'))
    expect(dom.buttons('Close')).toHaveLength(0)
    dom.replies.push({ status: 200, body: { id, status: 'paused' } })
    await dom.click('Open again')
    expect(dom.writes()[0]).toMatchObject({ url: `/api/v1/brands/${id}/reopen`, method: 'POST' })
    expect(dom.text()).toContain('Opened again, paused.')
  })

  it('hands a business to the person whose email is typed, and shows the core’s words when it is refused', async () => {
    await dom.mount(<BrandActions brand={brand('paused')} onChanged={async () => {}} />, sessionAs('owner'))
    await dom.click('Hand over')
    expect(dom.buttons('Hand over')[0]?.disabled).toBe(true)
    dom.type(`hand-${id}`, 'new@example.test')
    dom.replies.push({
      status: 404,
      body: { error: { code: 'no_such_person', message: 'There is no account with that email address.' } },
    })
    await dom.click('Hand over')
    expect(dom.writes()[0]).toMatchObject({
      url: `/api/v1/brands/${id}/hand-over`,
      method: 'POST',
      body: { email: 'new@example.test' },
    })
    expect(dom.text()).toContain('There is no account with that email address.')
    dom.replies.push({ status: 200, body: { id, newAdmin: 'u', peopleRemoved: 1 } })
    await dom.click('Hand over')
    expect(dom.text()).toContain('Handed over.')
  })
})
