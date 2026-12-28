// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Contact from '../src/app/(public)/contact/page'
import Terms from '../src/app/(public)/terms/page'
import { Dom, sessionAs } from './dom-support'

const company = { legalName: 'Example Company', addressLines: ['1 Example Road', 'Example Town 560000'] }
const support = { email: 'help@example.test', whatsapp: null }

const dom = new Dom()
beforeEach(() => {
  dom.start()
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(String(url).endsWith('/company') ? company : support),
  )
})
afterEach(() => dom.stop())

describe('the contact page', () => {
  it('shows who runs the service, the address, how to reach a person and whom to complain to', async () => {
    await dom.mount(<Contact />, sessionAs('viewer'))
    const text = dom.text()
    expect(dom.host.querySelector('h1')?.textContent).toBe('Contact us')
    for (const words of [
      'Example Company',
      '1 Example Road',
      'Example Town 560000',
      '29AAJCG5930D1ZK',
      'help@example.test',
      'Grievance Officer, Yesu Babu',
    ])
      expect(text, words).toContain(words)
  })
})

describe('the service terms', () => {
  it('name the company and its address', async () => {
    await dom.mount(<Terms />, sessionAs('viewer'))
    expect(dom.text()).toContain('Example Company')
    expect(dom.text()).toContain('1 Example Road')
    expect([...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain('/contact')
  })
})
