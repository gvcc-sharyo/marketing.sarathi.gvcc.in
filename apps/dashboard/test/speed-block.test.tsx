// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchReportScreen } from '../src/screens/SearchReport'
import { SpeedBlock } from '../src/screens/SpeedBlock'
import { speedWord, speedWords } from '../src/screens/speed-words'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/reports',
}))

const RID = '7a1b2c3d-0000-4000-8000-0000000000a1'
const T = '2026-12-16T10:03:00.000Z'
const NO_FIELD =
  "Google has too little data from real visitors to this site yet, so these numbers come from Google's own test on a phone."

let dom: Dom
beforeEach(() => {
  dom = new Dom()
  dom.start()
})
afterEach(() => dom.stop())

const at = (speed: unknown) => ({ measuredAt: T, host: 'example.com', pagesRead: 3, speed })

// The same cases as packages/shared/test/report-speed-words.test.ts: the two copies must say the same.
describe('speedWords (the dashboard copy)', () => {
  it('names the score with a word on Lighthouse’s bands', () => {
    expect([0, 49, 50, 89, 90, 100].map(speedWord)).toEqual([
      'Slow',
      'Slow',
      'Needs work',
      'Needs work',
      'Fast',
      'Fast',
    ])
  })

  it('a full reading without real-visitor data', () => {
    expect(
      speedWords({ mobile: 42, status: 'ok', lcpMs: 5234, cls: 0.31, tbtMs: 845, field: null, note: null }),
    ).toEqual({
      score: 42,
      word: 'Slow',
      lines: [
        'The main part of the page appears after 5.2 seconds. Under 2.5 seconds is good.',
        'Scripts keep the page from answering a tap for 0.8 seconds while it loads. Under 0.2 seconds is good.',
        'The page jumps about while it loads.',
        NO_FIELD,
      ],
    })
  })

  it('says what real visitors found, for the page or for the whole site', () => {
    const field = { overall: 'average' as const, lcp: null, inp: null, cls: null, wholeSite: false }
    expect(speedWords({ mobile: 75, status: 'ok', cls: 0.05, field }).lines).toEqual([
      'The page stays still while it loads.',
      'Real visitors using Chrome over the last 28 days found this page about average.',
    ])
    expect(
      speedWords({
        mobile: 95,
        status: 'ok',
        cls: 0.2,
        field: { ...field, overall: 'fast', wholeSite: true },
      }).lines,
    ).toEqual([
      'The page moves a little while it loads.',
      'Real visitors using Chrome over the last 28 days found your site fast.',
    ])
  })

  it('says plainly when speed could not be read, with the note, and reads an older report', () => {
    expect(speedWords({ mobile: null, status: 'not_set_up', note: 'Turned away.' }).lines).toEqual([
      "Phone speed was not measured this time: Google's speed check could not be used.",
      'Turned away.',
    ])
    expect(speedWords({ mobile: null, status: 'unavailable', note: null }).lines).toEqual([
      'Phone speed could not be measured this time.',
    ])
    expect(speedWords({ mobile: 72 })).toEqual({ score: 72, word: 'Needs work', lines: [] })
    expect(speedWords({ mobile: null }).lines).toEqual(['Phone speed was not measured for this report.'])
  })
})

describe('SpeedBlock', () => {
  it('shows the score with its word, the three plain lines and the real-visitor sentence', async () => {
    await dom.mount(
      <SpeedBlock
        measurements={at({
          mobile: 42,
          status: 'ok',
          lcpMs: 5234,
          cls: 0.31,
          tbtMs: 845,
          field: null,
          note: null,
        })}
      />,
      sessionAs('viewer'),
    )
    const text = dom.text()
    expect(text).toContain('How fast it loads on a phone')
    expect(text).toContain('42 out of 100')
    expect(text).toContain('Slow')
    expect(text).toContain('The main part of the page appears after 5.2 seconds.')
    expect(text).toContain('The page jumps about while it loads.')
    expect(text).toContain(NO_FIELD)
  })

  it('shows the plain status and the note when speed could not be read', async () => {
    await dom.mount(
      <SpeedBlock
        measurements={at({
          mobile: null,
          status: 'unavailable',
          note: "Google's speed check took too long to answer.",
        })}
      />,
      sessionAs('viewer'),
    )
    expect(dom.host.querySelector('[role="status"]')?.textContent).toBe(
      'Phone speed could not be measured this time.',
    )
    expect(dom.text()).toContain("Google's speed check took too long to answer.")
    expect(dom.text()).not.toContain('out of 100')
  })

  it('draws nothing without a speed part, or with one it cannot read', async () => {
    await dom.mount(<SpeedBlock measurements={null} />, sessionAs('viewer'))
    expect(dom.text()).toBe('')
    dom.stop()
    dom = new Dom()
    dom.start()
    await dom.mount(<SpeedBlock measurements={at({ mobile: 'fast' })} />, sessionAs('viewer'))
    expect(dom.text()).toBe('')
  })
})

describe('the report screen', () => {
  const report = (speed: unknown) => ({
    id: RID,
    state: 'ready',
    siteUrl: 'https://example.com',
    businessName: 'Example',
    otherNames: [],
    place: null,
    competitors: [],
    rerunOf: null,
    progress: null,
    measurements: at(speed),
    findings: [],
    questions: [],
    probes: [],
    summary: null,
    score: 80,
    scoreChange: null,
    comparison: null,
    source: 'owner',
    partial: false,
    partialReasons: [],
    failure: null,
    createdAt: T,
    finishedAt: T,
  })

  it('shows the speed block to a customer as well as to the owner', async () => {
    for (const role of ['brand_admin', 'owner'] as const) {
      dom.stop()
      dom = new Dom()
      dom.start()
      dom.replies.push({ status: 200, body: report({ mobile: 93, status: 'ok', field: null, note: null }) })
      await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs(role))
      expect(dom.text()).toContain('How fast it loads on a phone')
      expect(dom.text()).toContain('93 out of 100')
      expect(dom.text()).toContain('Fast')
    }
  })
})
