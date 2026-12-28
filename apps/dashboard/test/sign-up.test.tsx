// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/api/client'
import { SignUpForm, signUpMessage } from '../src/screens/site/SignUpForm'
import { Dom, brandId, sessionAs } from './dom-support'

const pushed: string[] = []
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (to: string) => pushed.push(to), replace: () => {} }),
  usePathname: () => '/sign-up',
}))

const dom = new Dom()
beforeEach(() => {
  pushed.length = 0
  dom.start()
})
afterEach(() => dom.stop())

const fill = () => {
  dom.type('biz', 'Greenleaf Organics')
  dom.type('site', 'greenleaf.example')
  dom.type('nm', 'Meera Rao')
  dom.type('em', ' meera@greenleaf.example ')
  dom.type('pw', 'a-long-enough-password')
}
const noSession = { status: 401, body: {} }

describe('the sign-up form', () => {
  it('makes the account, signs the person in and goes to choose services', async () => {
    await dom.mount(<SignUpForm />, sessionAs('brand_admin'))
    fill()
    dom.replies.push(
      { status: 201, body: { brandId } },
      noSession,
      { status: 200, body: {} },
      { status: 200, body: sessionAs('brand_admin') },
    )
    await dom.submit('Create account and choose services')
    expect(dom.calls[0]).toMatchObject({
      url: '/api/v1/sign-up',
      method: 'POST',
      body: {
        businessName: 'Greenleaf Organics',
        siteUrl: 'greenleaf.example',
        name: 'Meera Rao',
        email: 'meera@greenleaf.example',
        password: 'a-long-enough-password',
      },
    })
    expect(dom.writes()[1]?.url).toBe('/api/auth/sign-in/email')
    expect(pushed).toEqual([`/b/${brandId}/order`])
  })

  it('sets up the second sign-in step first when one is needed, and comes back to the shop', async () => {
    await dom.mount(<SignUpForm />, sessionAs('brand_admin'))
    fill()
    dom.replies.push(
      { status: 201, body: { brandId } },
      noSession,
      { status: 200, body: {} },
      { status: 200, body: { ...sessionAs('brand_admin'), enrolmentRequired: true } },
    )
    await dom.submit('Create account and choose services')
    expect(pushed).toEqual([`/enrol?next=${encodeURIComponent(`/b/${brandId}/order`)}`])
  })

  it('says why in plain words and stays on the page: closed, taken email, short password', async () => {
    await dom.mount(<SignUpForm />, sessionAs('brand_admin'))
    fill()
    dom.replies.push({ status: 409, body: { error: { code: 'account_exists', message: 'x' } } })
    await dom.submit('Create account and choose services')
    expect(dom.host.querySelector('[role=alert]')?.textContent).toContain('already an account for this email')
    dom.replies.push({
      status: 400,
      body: {
        error: {
          code: 'invalid_request',
          message: 'The request is not valid.',
          details: [{ part: 'body', path: 'password', message: 'x' }],
        },
      },
    })
    await dom.submit('Create account and choose services')
    expect(dom.host.querySelector('[role=alert]')?.textContent).toBe(
      'Your password is too short. Use a longer one.',
    )
    dom.replies.push({ status: 403, body: { error: { code: 'sign_up_closed', message: 'x' } } })
    await dom.submit('Create account and choose services')
    expect(dom.host.querySelector('[role=alert]')?.textContent).toBe(
      'Sign-up is not open yet. Ask for an invitation.',
    )
    expect(pushed).toEqual([])
    expect(dom.button('Create account and choose services').disabled).toBe(false)
  })

  it('links the privacy notice and the terms before the details are sent, without losing what was typed', async () => {
    await dom.mount(<SignUpForm />, sessionAs('brand_admin'))
    for (const href of ['/privacy', '/terms']) {
      const link = dom.host.querySelector<HTMLAnchorElement>(`form a[href="${href}"]`)
      expect(link, href).not.toBeNull()
      expect(link!.target).toBe('_blank')
    }
    const text = dom.text()
    expect(text).toContain('By creating an account you agree to the service terms')
    expect(text).toContain('18 or older')
    expect(text.indexOf('privacy notice')).toBeGreaterThan(-1)
    expect(text.indexOf('privacy notice')).toBeLessThan(text.indexOf('Create account and choose services'))
  })

  it('maps the other refusals', () => {
    expect(signUpMessage(new ApiError(429, 'too_many_attempts', 'x'))).toContain('Too many attempts')
    expect(signUpMessage(new ApiError(0, 'error', 'x'))).toContain('could not be reached')
    expect(signUpMessage(new ApiError(400, 'invalid_request', 'That website address is not valid.'))).toBe(
      'That website address is not valid.',
    )
    expect(signUpMessage(new Error('boom'))).toContain('could not be made')
  })
})
