// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCsrfToken } from '../src/api/client'
import { ConfirmEmail } from '../src/auth/ConfirmEmail'
import { Dom, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const press = async () => {
  act(() => dom.host.querySelector('button')!.click())
  await dom.settle()
}

describe('the email confirmation page', () => {
  it('confirms for a visitor who is not signed in, without sending them away', async () => {
    setCsrfToken(null)
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    dom.replies.push({ status: 401, body: { error: { code: 'unauthorized', message: 'Sign in.' } } })
    dom.replies.push({ status: 204 })
    await dom.mount(<ConfirmEmail token="abc.123.def" />, sessionAs('brand_admin'))
    await press()
    expect(dom.writes().map((c) => [c.url, c.body])).toEqual([
      ['/api/v1/confirm-email', { token: 'abc.123.def' }],
    ])
    expect(dom.text()).toContain('Your email address is confirmed.')
    expect(assign).not.toHaveBeenCalled()
  })

  it('says why when the link is no longer good', async () => {
    dom.replies.push({
      status: 400,
      body: { error: { code: 'link_not_valid', message: 'This link is not valid or has expired.' } },
    })
    await dom.mount(<ConfirmEmail token="abc.123.def" />, sessionAs('brand_admin'))
    await press()
    expect(dom.text()).toContain('This link is not valid or has expired.')
    expect(dom.text()).toContain('ask for a new link')
  })
})
