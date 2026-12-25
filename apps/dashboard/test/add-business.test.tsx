// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddBusiness } from '../src/screens/AddBusiness'
import { Dom, sessionAs } from './dom-support'

const assign = vi.fn()

const dom = new Dom()
beforeEach(() => {
  assign.mockClear()
  dom.start()
  Object.defineProperty(window.location, 'assign', { value: assign, configurable: true })
})
afterEach(() => dom.stop())

describe('adding another business', () => {
  it('sends the name and website, then goes to the shop of the new business', async () => {
    await dom.mount(<AddBusiness />, sessionAs('brand_admin'))
    dom.type('biz-name', 'Greenleaf Cafe')
    dom.type('biz-site', 'greenleaf-cafe.example')
    dom.replies.push({ status: 201, body: { brandId: 'new-brand' } })
    await dom.submit('Add and choose services')
    expect(dom.writes()).toEqual([
      {
        url: '/api/v1/account/businesses',
        method: 'POST',
        body: { businessName: 'Greenleaf Cafe', siteUrl: 'greenleaf-cafe.example' },
      },
    ])
    expect(assign).toHaveBeenCalledWith('/b/new-brand/order')
  })

  it('says why in plain words when it is refused, and keeps what was typed', async () => {
    await dom.mount(<AddBusiness />, sessionAs('brand_admin'))
    dom.type('biz-name', 'Greenleaf Cafe')
    dom.type('biz-site', 'greenleaf-cafe.example')
    dom.replies.push({
      status: 409,
      body: {
        error: {
          code: 'too_many_businesses',
          message: 'This account already has the most businesses it can hold.',
        },
      },
    })
    await dom.submit('Add and choose services')
    expect(dom.text()).toContain('already has the most businesses')
    expect(dom.field('biz-name')?.value).toBe('Greenleaf Cafe')
  })
})
