// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TERMS_VERSION as RECORDED } from '../../../packages/shared/src/terms'
import { InviteForm } from '../src/auth/InviteForm'
import { TERMS_VERSION } from '../src/screens/site/terms-version'
import { Dom, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

describe('the wording of the terms', () => {
  it('has one version on the pages and in the record', () => {
    expect(TERMS_VERSION).toBe(RECORDED)
  })

  it('is what an invited person is told they accept by joining', async () => {
    const invite = { email: 'me@example.test', role: 'viewer', brandName: 'Greenleaf' } as const
    await dom.mount(
      <InviteForm state={{ kind: 'ready', invite }} busy={false} error={null} onSubmit={() => {}} />,
      sessionAs('viewer'),
    )
    expect(dom.text()).toContain('By joining you agree to the service terms')
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toEqual(expect.arrayContaining(['/terms', '/privacy']))
  })
})
