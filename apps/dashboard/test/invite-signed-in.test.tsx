// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InviteScreen } from '../src/auth/InviteScreen'
import { Dom, sessionAs } from './dom-support'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: () => {} }) }))

const dom = new Dom()
beforeEach(() => {
  push.mockClear()
  dom.start()
})
afterEach(() => dom.stop())

const invite = { email: 'me@example.test', role: 'brand_admin', brandName: 'Greenleaf Café' }
const session = (email: string) => ({ ...sessionAs('brand_admin'), user: { id: 'u1', email, name: 'Me' } })

describe('an invite opened while signed in', () => {
  it('offers to add the business to the account when the email matches, and adds it', async () => {
    dom.replies.push(
      { status: 200, body: invite },
      { status: 200, body: session('me@example.test') },
      { status: 200, body: { brandId: 'b2', role: 'brand_admin' } },
    )
    await dom.mount(<InviteScreen token={'t'.repeat(43)} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Add Greenleaf Café to your account')
    await dom.click('Add this business to my account')
    expect(dom.calls.at(-1)).toMatchObject({
      url: expect.stringContaining('/invites/accept-signed-in'),
      method: 'POST',
    })
    expect(push).toHaveBeenCalledWith('/')
  })

  it('shows the usual new-account form when nobody is signed in or the email differs', async () => {
    dom.replies.push({ status: 200, body: invite }, { status: 200, body: session('other@example.test') })
    await dom.mount(<InviteScreen token={'t'.repeat(43)} />, sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('to your account')
    expect(dom.text()).toContain('Greenleaf Café')
  })
})
