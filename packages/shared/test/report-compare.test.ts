import { describe, expect, it } from 'vitest'
import {
  compareReports,
  reportComparisonSchema,
  type ComparedReport,
  type Finding,
  type ProbeResult,
} from '../src/index.ts'

const finding = (id: string, severity: Finding['severity'] = 'medium'): Finding => ({
  id,
  severity,
  title: `Title of ${id}`,
  evidence: { urls: [], value: null },
})
const probe = (question: string, over: Partial<ProbeResult> = {}): ProbeResult => ({
  question,
  answer: 'An answer.',
  sources: [],
  named: false,
  namedSentence: null,
  cited: false,
  otherDomains: [],
  competitorsNamed: [],
  notMeasured: false,
  ...over,
})
const report = (id: string, over: Partial<ComparedReport> = {}): ComparedReport => ({
  id,
  createdAt: '2026-12-01T05:00:00.000Z',
  score: 60,
  findings: [],
  probes: [],
  ...over,
})
const ID = '7a1b2c3d-0000-4000-8000-0000000000a1'

describe('compareReports', () => {
  it('sorts findings into fixed, new and still open, and gives the score change', () => {
    const before = report(ID, {
      score: 55,
      findings: [finding('no_title', 'high'), finding('no_sitemap'), finding('no_llms', 'low')],
    })
    const after = report('later', {
      score: 71,
      findings: [finding('no_sitemap'), finding('slow_site', 'high')],
    })
    const c = compareReports(before, after)
    expect(c.scoreChange).toBe(16)
    expect(c.fixed.map((f) => f.id)).toEqual(['no_title', 'no_llms'])
    expect(c.newlyBroken).toEqual([{ id: 'slow_site', severity: 'high', title: 'Title of slow_site' }])
    expect(c.stillOpen.map((f) => f.id)).toEqual(['no_sitemap'])
    expect(c.previousReportId).toBe(ID)
  })

  it('has no score change when either report has no score', () => {
    expect(compareReports(report('a', { score: null }), report('b', { score: 70 })).scoreChange).toBeNull()
    expect(compareReports(report('a', { score: 70 }), report('b', { score: null })).scoreChange).toBeNull()
  })

  it('counts AI answers that name and cite the business, leaving out questions that could not be asked', () => {
    const before = report('a', {
      probes: [
        probe('Q1', { named: true, cited: true }),
        probe('Q2'),
        probe('Q3', { notMeasured: true, named: true }),
      ],
    })
    const after = report('b', {
      probes: [
        probe('q1', { named: true }),
        probe('Q2', { named: true, cited: true }),
        probe('Q3', { named: true }),
      ],
    })
    const c = compareReports(before, after)
    expect([c.aiNamedBefore, c.askedBefore]).toEqual([1, 2])
    expect([c.aiNamedAfter, c.askedAfter]).toEqual([3, 3])
    expect([c.citedBefore, c.citedAfter]).toEqual([1, 1])
  })

  it('says whether the same questions were asked, ignoring case', () => {
    const before = report('a', { probes: [probe('Who is best?'), probe('Where to buy?')] })
    expect(compareReports(before, report('b', { probes: [probe('who is best?')] })).sameQuestions).toBe(true)
    expect(compareReports(before, report('b', { probes: [probe('Something new?')] })).sameQuestions).toBe(
      false,
    )
    expect(compareReports(before, report('b')).sameQuestions).toBe(false)
  })

  it('lists the competitors the answers named now, and which are new', () => {
    const before = report('a', { probes: [probe('Q1', { competitorsNamed: ['rival.in'] })] })
    const after = report('b', {
      probes: [
        probe('Q1', { competitorsNamed: ['rival.in', 'newcomer.in'] }),
        probe('Q2', { competitorsNamed: ['rival.in'] }),
      ],
    })
    const c = compareReports(before, after)
    expect(c.competitorsSeen).toEqual(['newcomer.in', 'rival.in'])
    expect(c.newCompetitors).toEqual(['newcomer.in'])
  })

  it('produces something the schema accepts', () => {
    const c = compareReports(report(ID, { findings: [finding('a')] }), report('b'))
    expect(reportComparisonSchema.safeParse(c).success).toBe(true)
  })
})
