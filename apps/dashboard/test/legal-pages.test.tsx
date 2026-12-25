// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Privacy from '../src/app/(public)/privacy/page'
import Terms from '../src/app/(public)/terms/page'
import { Dom, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

describe('the service terms and the privacy notice', () => {
  it('show every section and say plainly that the wording is a draft', async () => {
    await dom.mount(<Terms />, sessionAs('viewer'))
    expect(dom.host.querySelector('h1')?.textContent).toBe('Service terms')
    expect(dom.host.querySelectorAll('h2').length).toBeGreaterThanOrEqual(7)
    expect(dom.host.querySelector('[role=note]')?.textContent).toContain('Draft for review')
    expect(dom.host.textContent).toContain('GST at 18%')
    dom.stop()
    dom.start()
    await dom.mount(<Privacy />, sessionAs('viewer'))
    expect(dom.host.querySelector('h1')?.textContent).toBe('Privacy notice')
    expect(dom.host.textContent).toContain('never stored by us')
    expect([...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain('/refunds')
  })
})
