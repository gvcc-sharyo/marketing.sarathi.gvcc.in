// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CodeForm } from '../src/screens/CodeForm'
import { Dom, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const form = (onSubmit: (code: string) => void) => (
  <CodeForm id="x" title="Stop?" explain="e" submitLabel="Go" busy={false} error={null} onSubmit={onSubmit} />
)

describe('the code form', () => {
  it('asks for the six digits and waits for them when the second factor is on', async () => {
    const sent: string[] = []
    await dom.mount(
      form((c) => sent.push(c)),
      sessionAs('brand_admin'),
    )
    expect(dom.button('Go').disabled).toBe(true)
    dom.type('x-code', '123456')
    await dom.submit('Go')
    expect(sent).toEqual(['123456'])
  })

  it('hides the code field and sends a placeholder when staging has the second factor off', async () => {
    const sent: string[] = []
    const session = { ...sessionAs('brand_admin'), secondFactorOff: true }
    await dom.mount(
      form((c) => sent.push(c)),
      session,
    )
    expect(dom.button('Go').disabled).toBe(false)
    expect(dom.field('x-code')?.closest('.field')?.hasAttribute('hidden')).toBe(true)
    await dom.submit('Go')
    expect(sent).toEqual(['000000'])
  })
})
