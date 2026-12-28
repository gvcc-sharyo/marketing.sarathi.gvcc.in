// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FrameContext } from '../src/frame/frame-context'
import { SearchReportsScreen } from '../src/screens/SearchReports'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/search',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const inFrame = (selfServe: boolean) => (
  <FrameContext value={{ refreshStatus: async () => {}, brand: { name: 'Greenleaf', selfServe } }}>
    <SearchReportsScreen brandId={brandId} />
  </FrameContext>
)

describe('the reports list for a customer', () => {
  it('is called Reports and does not tell a customer to run one, since only the owner can', async () => {
    dom.replies.push({ status: 200, body: { reports: [] } })
    await dom.mount(inFrame(true), sessionAs('brand_admin'))
    expect(dom.text()).toContain('Reports')
    expect(dom.text()).not.toContain('Run one')
    expect(dom.text()).not.toContain('Search')
    expect(dom.text()).toContain('Your website report appears here')
  })

  it('keeps the staff wording on a staff-run brand', async () => {
    dom.replies.push({ status: 200, body: { reports: [] } })
    await dom.mount(inFrame(false), sessionAs('brand_admin'))
    expect(dom.text()).toContain('Search')
    expect(dom.text()).toContain('Run one to see how findable this site is.')
  })

  const T = '2026-12-16T10:03:00.000Z'
  const listed = {
    reports: [
      {
        id: brandId,
        createdAt: T,
        siteUrl: 'https://greenleaf.example/',
        state: 'ready',
        score: 66,
        scoreChange: 4,
        partial: false,
      },
    ],
  }

  it('tells a customer the website is checked every month', async () => {
    dom.replies.push({ status: 200, body: listed })
    await dom.mount(inFrame(true), sessionAs('brand_admin'))
    expect(dom.text()).toContain('We check your website every month and show what changed.')
  })

  it('does not say so on a staff-run brand, where checks are run by hand', async () => {
    dom.replies.push({ status: 200, body: listed })
    await dom.mount(inFrame(false), sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('every month')
  })
})
