// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CampaignDetail } from '../src/screens/CampaignDetail'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/campaigns/meta',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const detail = (perDay: Array<{ day: string; inrMicros: string }>, spent: string) => ({
  platform: 'meta',
  capInr: 20000,
  spentInrMicros: spent,
  perDay,
  monthEnds: '2026-12-31',
})

describe('an ad platform’s own page', () => {
  it('shows the cap, what was spent each day, and says visits come once an ad runs', async () => {
    dom.replies.push({
      status: 200,
      body: detail(
        [
          { day: '2026-12-19', inrMicros: '500000000' },
          { day: '2026-12-20', inrMicros: '1500000000' },
        ],
        '2000000000',
      ),
    })
    await dom.mount(<CampaignDetail brandId={brandId} platform="meta" />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Meta ads')
    expect(text).toContain('₹2,000')
    expect(text).toContain('of ₹20,000 cap')
    expect(text).toContain('19 Dec')
    expect(text).toContain('₹1,500')
    expect(text).toContain('Nothing yet')
    expect(text).toContain('The ads stop by themselves when ₹20,000 is spent')
    expect(dom.host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('10')
    expect([...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain(
      `/b/${brandId}/campaigns`,
    )
  })

  it('says so when nothing has been spent', async () => {
    dom.replies.push({ status: 200, body: detail([{ day: '2026-12-20', inrMicros: '0' }], '0') })
    await dom.mount(<CampaignDetail brandId={brandId} platform="meta" />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Nothing has been spent on Meta ads this month.')
  })
})
