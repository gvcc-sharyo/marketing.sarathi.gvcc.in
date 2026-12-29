// @vitest-environment happy-dom
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Privacy from '../src/app/(public)/privacy/page'
import Refunds from '../src/app/(public)/refunds/page'
import Terms from '../src/app/(public)/terms/page'
import { Dom, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

describe('the service terms and the privacy notice', () => {
  it('show every section, carry the date they were last changed and no draft banner', async () => {
    await dom.mount(<Terms />, sessionAs('viewer'))
    expect(dom.host.querySelector('h1')?.textContent).toBe('Service terms')
    expect(dom.host.querySelectorAll('h2').length).toBeGreaterThanOrEqual(7)
    expect(dom.text()).not.toContain('Draft for review')
    expect(dom.text()).toContain('Last updated 29 December 2026')
    expect(dom.host.textContent).toContain('GST at 18%')
    dom.stop()
    dom.start()
    await dom.mount(<Privacy />, sessionAs('viewer'))
    expect(dom.host.querySelector('h1')?.textContent).toBe('Privacy notice')
    expect(dom.host.textContent).toContain('never stored by us')
    expect([...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain('/refunds')
  })

  it('promise no automatic renewal, and keep data for 30 days on every page', async () => {
    for (const Page of [Terms, Privacy, Refunds]) {
      dom.stop()
      dom.start()
      await dom.mount(<Page />, sessionAs('viewer'))
      const text = dom.text()
      expect(text).not.toMatch(/renew/i)
      expect(text).not.toContain('90 days')
    }
    expect(dom.text()).toContain('30 days')
  })
})

describe('what Indian consumer and data law ask the two pages to say', () => {
  const read = async (page: ReactElement) => {
    await dom.mount(page, sessionAs('viewer'))
    return dom.text()
  }

  it('tells a customer how to complain, and by when they will hear back, on both pages', async () => {
    for (const page of [<Terms key="t" />, <Privacy key="p" />]) {
      dom.stop()
      dom.start()
      const text = await read(page)
      expect(text).toContain('Grievance Officer, Yesu Babu')
      expect(text).toContain('48 hours')
      expect(text).toContain('one month')
    }
  })

  it('says in the terms who may sign up, what we owe if something goes wrong, and which courts decide', async () => {
    const text = await read(<Terms />)
    expect(text).toContain('18 or older')
    expect(text).toContain('12 months before')
    expect(text).toContain('rights as a consumer')
    expect(text).toContain('courts in Karnataka')
  })

  it('says in the privacy notice what is logged, who processes it abroad and how to take consent back', async () => {
    const text = await read(<Privacy />)
    expect(text).toContain('internet address')
    expect(text).toContain('Gemini')
    expect(text).toContain('outside India')
    expect(text).toContain('withdraw your consent')
    expect(text).toContain('security breach')
    expect(text).toContain('Data Protection Board of India')
  })
})

describe('the two pages say only what the product does', () => {
  const read = async (page: ReactElement) => {
    await dom.mount(page, sessionAs('viewer'))
    return dom.text()
  }

  it('says in the terms what may not be made, what happens then, and how posting and delivery work', async () => {
    const text = await read(<Terms />)
    for (const words of [
      'post an approved post yourself',
      'delivered online',
      'pretends to be another person',
      'harms a child',
      'suspend or end your account',
      'report an offence',
      'label that says a picture or video was made or changed with AI',
    ])
      expect(text, words).toContain(words)
  })

  it('names who receives the data and how long it stays, and drops what is not true', async () => {
    const text = await read(<Privacy />)
    for (const words of [
      'Anthropic',
      'Gemini',
      'Razorpay',
      'Cloudflare',
      'Sentry',
      'backups for up to 12 months',
      'ask us for a copy',
      'a short description of the scene',
      'never ask for the password of your social accounts',
    ])
      expect(text, words).toContain(words)
    for (const words of ['Runway', 'Higgsfield', '2 years', 'stay downloadable', 'accounts you connect'])
      expect(text, words).not.toContain(words)
    expect(text).not.toContain('free website check reads')
  })

  it('gives content complaints the shorter times the IT rules set, on both pages', async () => {
    for (const page of [<Terms key="t" />, <Privacy key="p" />]) {
      dom.stop()
      dom.start()
      const text = await read(page)
      expect(text).toContain('24 hours')
      expect(text).toContain('within 7 days')
    }
  })
})

describe('the refunds page', () => {
  it('says a person handles refunds, asked for by email with the invoice number, and promises no automation', async () => {
    dom.replies.push({ status: 200, body: { email: 'help@example.test', whatsapp: '+910000000000' } })
    await dom.mount(<Refunds />, sessionAs('viewer'))
    const text = dom.text()
    expect(dom.host.querySelector('h1')?.textContent).toBe('Refunds and stopping')
    expect(text).toContain('invoice number')
    expect(text).toContain('Charged twice')
    expect(text).toContain('Nothing is charged automatically')
    expect(text).not.toContain('Ask for a refund')
    expect(text).not.toContain('refunded automatically')
    expect(text).not.toContain('without asking')
    expect(text).toContain('30 days')
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toContain('mailto:help@example.test')
    expect(links).toContain('https://wa.me/910000000000')
  })

  it('says to ask the account contact when no support contact is set', async () => {
    dom.replies.push({ status: 200, body: { email: null, whatsapp: null } })
    await dom.mount(<Refunds />, sessionAs('viewer'))
    expect(dom.text()).toContain('Ask your account contact.')
    expect(dom.host.querySelector('a[href^="mailto:"]')).toBeNull()
  })
})
