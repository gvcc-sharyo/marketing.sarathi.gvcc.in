import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { HomeBlocks as Blocks } from '../src/screens/HomeBlocks'
import { AllBrandsList } from '../src/screens/AllBrands'
import { formatMicros } from '../src/screens/format'

const NOW = Date.parse('2026-10-20T12:00:00Z')
const brandId = '6c77c301-7cb4-4c81-8551-1a0fbe6dce41'

const full = {
  results: {
    runsThisMonth: 4,
    costThisMonth: { usdMicros: '1234567', inrMicros: '102469061' },
    lastRuns: [],
  },
  progress: { jobs: { waiting: 1, running: 2, held: 0, dead: 1, finished: 9 } },
  waiting: { awaitingApproval: 3, oldestWaitingSince: '2026-10-18T12:00:00.000Z' },
  problems: { deadJobs: 1, openAlerts: 2, reviewCalls: 0 },
}

// The owner's view; the dead-letter link for other roles is in dead-letters.test.tsx.
const HomeBlocks = (props: Omit<Parameters<typeof Blocks>[0], 'canSeeDeadLetters'>) => (
  <Blocks {...props} canSeeDeadLetters />
)

const headings = (html: string) => [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1])

describe('the home screen', () => {
  it('says where the work stands in plain words, and names who did a run', () => {
    const run = {
      id: brandId,
      agent: 'report_probe',
      state: 'succeeded' as const,
      startedByKind: 'user' as const,
      finishedAt: null,
      startedAt: '2026-10-19T09:00:00.000Z',
      cost: { usdMicros: '1000000', inrMicros: '93000000' },
    }
    const home = { ...full, results: { ...full.results, lastRuns: [run] } }
    const html = renderToStaticMarkup(<HomeBlocks brandId={brandId} home={home} now={NOW} />)
    for (const words of [
      'SEO Specialist',
      'Waiting to start',
      'In progress now',
      'On hold while work is stopped',
      'Could not be finished',
    ])
      expect(html).toContain(words)
    for (const words of ['Report probe', 'Held by the kill switch', 'Failed for good', 'Model calls'])
      expect(html).not.toContain(words)
  })

  it('shows the four blocks in order: Today first, then results, progress, problems', () => {
    const html = renderToStaticMarkup(<HomeBlocks brandId={brandId} home={full} now={NOW} />)
    expect(headings(html)).toEqual(['Today', 'Results', 'Progress', 'Problems'])
    expect(html).toContain('₹102.47 <small>US$1.23</small>')
    expect(html).toContain(`href="/b/${brandId}/inbox"`)
    expect(html).not.toContain('Waiting for you')
  })

  it('leaves out a block whose data is null for the role', () => {
    const viewer = { ...full, results: null, progress: null, waiting: null }
    expect(headings(renderToStaticMarkup(<HomeBlocks brandId={brandId} home={viewer} now={NOW} />))).toEqual([
      'Problems',
    ])
    const approver = { ...full, results: null, progress: null }
    expect(
      headings(renderToStaticMarkup(<HomeBlocks brandId={brandId} home={approver} now={NOW} />)),
    ).toEqual(['Today', 'Problems'])
  })

  it('shows problems only when a count is above zero', () => {
    const calm = { ...full, problems: { deadJobs: 0, openAlerts: 0, reviewCalls: 0 } }
    const html = renderToStaticMarkup(<HomeBlocks brandId={brandId} home={calm} now={NOW} />)
    expect(headings(html)).toEqual(['Today', 'Results', 'Progress'])
    const one = { ...full, problems: { deadJobs: 0, openAlerts: 0, reviewCalls: 1 } }
    expect(headings(renderToStaticMarkup(<HomeBlocks brandId={brandId} home={one} now={NOW} />))).toContain(
      'Problems',
    )
  })

  it('lists every brand as a row of figures, as in the design: waiting, overdue, shadow mode, alerts, Open', () => {
    const html = renderToStaticMarkup(
      <AllBrandsList
        now={NOW}
        rows={[
          {
            brand: { id: brandId, name: 'Aztek Global', slug: 'aztek', status: 'active' },
            home: full,
            shadowMode: false,
            overdue: 2,
          },
          {
            brand: {
              id: '7c77c301-7cb4-4c81-8551-1a0fbe6dce41',
              name: 'Test brand',
              slug: 't',
              status: 'onboarding',
            },
            home: null,
            shadowMode: true,
            overdue: 0,
          },
        ]}
      />,
    )
    expect(html).toContain('Aztek Global')
    expect(html).toContain('Test brand')
    expect(html).toContain(`href="/b/${brandId}"`)
    for (const label of ['Items waiting', 'Overdue', 'Shadow mode', 'Alerts']) expect(html).toContain(label)
    expect((html.match(/>Open</g) ?? []).length).toBe(2)
    // the overdue figure is red when there is one; shadow mode reads On or Off
    expect(html).toMatch(/class="v late"[^>]*>2</)
    expect(html).toContain('>Off<')
    expect(html).toContain('>On<')
    expect(html).toContain('Could not load the figures')
    expect(html).not.toMatch(/\sstyle=/)
  })
})

describe('money from millionths', () => {
  it('formats without going through floating point', () => {
    expect(formatMicros('1234567', 'USD')).toBe('$1.234567')
    expect(formatMicros('0', 'USD')).toBe('$0.000000')
    expect(formatMicros('123456789000001', 'INR')).toBe('₹12,34,56,789.000001')
    expect(formatMicros('9007199254740993000000', 'USD')).toBe('$9,007,199,254,740,993.000000')
  })
})

describe('the blocks after Today', () => {
  it('are held back while Today is still being read, so nothing on screen is pushed down when its cards arrive', () => {
    const held = renderToStaticMarkup(<HomeBlocks brandId={brandId} home={full} now={NOW} holdBelow />)
    expect(headings(held)).toEqual(['Today'])
    // Without Today to wait for, nothing is held.
    const none = { ...full, waiting: null }
    expect(
      headings(renderToStaticMarkup(<HomeBlocks brandId={brandId} home={none} now={NOW} holdBelow />)),
    ).toEqual(['Results', 'Progress', 'Problems'])
  })
})
