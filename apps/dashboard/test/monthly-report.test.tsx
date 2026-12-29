// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MonthlyReport } from '../src/screens/MonthlyReport'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/reports/month',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const NOW = Date.parse('2026-12-20T10:00:00Z')
const reply = (over: Record<string, unknown> = {}) => ({
  month: '2026-12',
  posts: { planned: 18, posted: 17, waiting: 1 },
  decisions: { approved: 17, changesRequested: 4, rejected: 1 },
  website: {
    reportId: '7a1b2c3d-0000-4000-8000-00000000b001',
    checkedAt: '2026-12-03T05:00:00.000Z',
    score: 71,
    scoreChange: 9,
    asked: 30,
    named: 14,
    toFix: ['Home page has no title.'],
    openCount: 5,
    questions: 10,
    competitors: [{ name: 'basket.example', questions: 4 }],
  },
  renewsOn: '2027-01-15',
  ...over,
})

describe('the monthly report', () => {
  it('says the month in plain words, with its figures and a way to the full check', async () => {
    dom.replies.push({ status: 200, body: reply() })
    await dom.mount(<MonthlyReport brandId={brandId} now={NOW} />, sessionAs('viewer'))
    const text = dom.text()
    expect(text).toContain('Monthly report: December 2026')
    expect(text).toContain(
      '17 of 18 planned posts went out. Your website scored 71 out of 100, up 9. AI assistants named you in 14 of 30 answers.',
    )
    const cards = [...dom.host.querySelectorAll('.kpi-row .panel')].map((c) => c.textContent)
    expect(cards).toEqual([
      'Website score71 out of 100Up 9 since the check before this month',
      'AI answers that name you14 of 30',
      'Posts published17 of 181 waiting for you',
    ])
    expect(text).toContain('Approved17')
    expect(text).toContain('Sent back for changes4')
    expect(text).toContain('Home page has no title.')
    expect(text).toContain('5 things to fix in all')
    expect(text).toContain('15 Jan 2027')
    expect(text).toContain('basket.example, named in the answers to 4 of 10 questions')
    expect(text).toContain('Visits from your posts are not measured yet')
    expect(dom.host.querySelector('a[href$="/reports/7a1b2c3d-0000-4000-8000-00000000b001"]')).not.toBeNull()
    expect(dom.calls[0]!.url).toBe(`/api/v1/brands/${brandId}/month-summary?month=2026-12`)
    const pdf = dom.host.querySelector<HTMLAnchorElement>('a[download]')
    expect(pdf?.textContent).toBe('Download PDF')
    expect(pdf?.getAttribute('href')).toBe(`/api/v1/brands/${brandId}/month-summary/pdf?month=2026-12`)
  })

  it('opens on the month it is in India, not the month it still is in London', async () => {
    dom.replies.push({ status: 200, body: reply({ month: '2027-01' }) })
    // 02:00 on 1 January 2027 in India.
    const early = Date.parse('2026-12-31T20:30:00Z')
    await dom.mount(<MonthlyReport brandId={brandId} now={early} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Monthly report: January 2027')
    expect(dom.calls[0]!.url).toContain('month=2027-01')
  })

  it('invents nothing for a month with no check and no posts, and reads another month when chosen', async () => {
    const empty = {
      posts: { planned: 0, posted: 0, waiting: 0 },
      decisions: { approved: 0, changesRequested: 0, rejected: 0 },
      website: null,
      renewsOn: null,
    }
    dom.replies.push(
      { status: 200, body: reply(empty) },
      { status: 200, body: reply({ ...empty, month: '2026-11' }) },
    )
    await dom.mount(<MonthlyReport brandId={brandId} now={NOW} />, sessionAs('viewer'))
    expect(dom.text()).toContain('No posts were planned this month.')
    expect(dom.text()).toContain('No website check was made this month.')
    expect(dom.text()).not.toContain('out of 100')
    const select = dom.host.querySelector<HTMLSelectElement>('#report-month')!
    await act(async () => {
      select.value = '2026-11'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await dom.settle()
    expect(dom.calls.at(-1)!.url).toContain('month=2026-11')
    expect(dom.text()).toContain('Monthly report: November 2026')
  })
})
