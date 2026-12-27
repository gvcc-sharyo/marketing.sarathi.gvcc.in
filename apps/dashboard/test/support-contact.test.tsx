// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { HelpDrawer } from '../src/frame/HelpDrawer'
import { PublicSupportContact, SupportContact } from '../src/frame/SupportContact'
import { Dom, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const links = () => [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))

describe('where to reach a person', () => {
  it('says to ask the account contact when nothing is set, with no link', () => {
    for (const support of [null, undefined, { email: null, whatsapp: null }]) {
      const html = renderToStaticMarkup(<SupportContact support={support} />)
      expect(html).toContain('Ask your account contact.')
      expect(html).not.toContain('<a')
    }
  })

  it('links the email and the WhatsApp number when they are set', () => {
    const both = renderToStaticMarkup(
      <SupportContact support={{ email: 'help@example.test', whatsapp: '+910000000000' }} />,
    )
    expect(both).toContain('href="mailto:help@example.test"')
    expect(both).toContain('href="https://wa.me/910000000000"')
    expect(both).not.toContain('Ask your account contact')
    const one = renderToStaticMarkup(<SupportContact support={{ email: null, whatsapp: '+910000000000' }} />)
    expect(one).toContain('https://wa.me/910000000000')
    expect(one).not.toContain('mailto:')
  })

  it('reads the contact on a public page, and falls back calmly when it cannot', async () => {
    dom.replies.push({ status: 200, body: { email: 'help@example.test', whatsapp: null } })
    await dom.mount(<PublicSupportContact />, sessionAs('viewer'))
    expect(dom.calls.map((c) => c.url)).toEqual(['/api/v1/support-contact'])
    expect(links()).toEqual(['mailto:help@example.test'])
    dom.stop()
    dom.start()
    await dom.mount(<PublicSupportContact />, sessionAs('viewer'))
    expect(dom.text()).toContain('Ask your account contact.')
    expect(dom.text()).not.toContain('Could not')
  })

  it('shows the session’s contact in Help, or the calm line', async () => {
    const withSupport = {
      ...sessionAs('brand_admin'),
      support: { email: 'help@example.test', whatsapp: null },
    }
    await dom.mount(<HelpDrawer open onClose={() => {}} />, withSupport)
    expect(dom.text()).toContain('Need a person?')
    expect(links()).toContain('mailto:help@example.test')
    dom.stop()
    dom.start()
    await dom.mount(<HelpDrawer open onClose={() => {}} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Ask your account contact.')
    expect(dom.calls).toHaveLength(0)
  })
})
