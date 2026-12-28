import { describe, expect, it } from 'vitest'
import {
  answerCounts,
  compareReports,
  reportComparisonSchema,
  type ComparedReport,
  type EngineResult,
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

// Ten questions put three times each: `named` of the 30 answers name the business.
const repeated = (named: number): ProbeResult[] =>
  Array.from({ length: 10 }, (_, i) => {
    const n = Math.max(0, Math.min(3, named - i * 3))
    return probe(`Question ${i}?`, { named: n > 0, timesAsked: 3, timesNamed: n, timesCited: 0 })
  })

describe('answers, not questions', () => {
  it('counts every answer of a repeated question, and one for an older report', () => {
    expect(answerCounts(repeated(7))).toEqual({ asked: 30, named: 7, cited: 0 })
    expect(
      answerCounts([probe('Q1', { named: true, cited: true }), probe('Q2', { notMeasured: true })]),
    ).toEqual({
      asked: 1,
      named: 1,
      cited: 1,
    })
  })

  it('says "about the same" when the move is inside the margin of error at 30 answers', () => {
    const c = compareReports(report('a', { probes: repeated(6) }), report('b', { probes: repeated(9) }))
    expect([c.aiNamedBefore, c.aiNamedAfter, c.askedBefore, c.askedAfter]).toEqual([6, 9, 30, 30])
    expect(c.aiNamedChange).toBe('about_the_same')
  })

  it('calls a move real only when it passes the margin: 3 of 30 to 15 of 30 is more, and the other way fewer', () => {
    expect(
      compareReports(report('a', { probes: repeated(3) }), report('b', { probes: repeated(15) }))
        .aiNamedChange,
    ).toBe('more')
    expect(
      compareReports(report('a', { probes: repeated(15) }), report('b', { probes: repeated(3) }))
        .aiNamedChange,
    ).toBe('fewer')
  })

  it('does not call a move when either month has too few answers (an older single-answer report)', () => {
    const old = report('a', {
      probes: Array.from({ length: 10 }, (_, i) => probe(`Question ${i}?`, { named: i < 2 })),
    })
    expect(compareReports(old, report('b', { probes: repeated(15) })).aiNamedChange).toBe('too_few')
    expect(compareReports(report('a', { probes: repeated(15) }), old).aiNamedChange).toBe('too_few')
  })

  it('a phone-speed problem that is gone is fixed, and one that appears is new, by its id', () => {
    const slow = finding('speed_slow', 'high')
    const lcp = finding('speed_main_part_slow', 'low')
    const jumps = finding('speed_page_jumps', 'low')
    const c = compareReports(
      report('a', { findings: [slow, lcp] }),
      report('b', { findings: [finding('speed_needs_work'), lcp, jumps] }),
    )
    expect(c.fixed.map((f) => f.id)).toEqual(['speed_slow'])
    expect(c.newlyBroken.map((f) => f.id)).toEqual(['speed_needs_work', 'speed_page_jumps'])
    expect(c.stillOpen.map((f) => f.id)).toEqual(['speed_main_part_slow'])
  })

  it('a month whose speed was not measured never shows a speed problem as fixed or new', () => {
    const slow = report('a', { findings: [finding('speed_slow', 'high'), finding('no_sitemap')] })
    const unmeasured = report('b', { speedMeasured: false })
    expect(compareReports(slow, unmeasured).fixed.map((f) => f.id)).toEqual(['no_sitemap'])
    const back = compareReports(
      report('a', { speedMeasured: false }),
      report('b', { findings: [finding('speed_slow', 'high')] }),
    )
    expect(back.newlyBroken).toEqual([])
    expect(back.stillOpen).toEqual([])
    // An older stored report says nothing about it: it is compared as before.
    expect(compareReports(slow, report('b')).fixed.map((f) => f.id)).toEqual(['speed_slow', 'no_sitemap'])
  })

  it('leaves a retired finding out, so it never shows as fixed', () => {
    const c = compareReports(report('a', { findings: [finding('no_llms_txt', 'low')] }), report('b'))
    expect(c.fixed).toEqual([])
  })
})

const gemini = (probes: ProbeResult[], status: EngineResult['status'] = 'ok'): EngineResult => ({
  engine: 'gemini',
  model: 'gemini-3.5-flash-lite',
  status,
  note: null,
  probes,
})

describe('a second engine, compared on its own answers', () => {
  it("works out each engine apart and never adds its answers to Claude's", () => {
    const c = compareReports(
      report(ID, { probes: repeated(15), engines: [gemini(repeated(3))] }),
      report('b', { probes: repeated(15), engines: [gemini(repeated(15))] }),
    )
    // Claude alone: 15 of 30 both months, whatever Gemini did.
    expect([c.aiNamedBefore, c.aiNamedAfter, c.askedBefore, c.askedAfter]).toEqual([15, 15, 30, 30])
    expect(c.aiNamedChange).toBe('about_the_same')
    expect(c.engines).toEqual([
      {
        engine: 'gemini',
        aiNamedChange: 'more',
        aiNamedBefore: 3,
        aiNamedAfter: 15,
        citedBefore: 0,
        citedAfter: 0,
        askedBefore: 30,
        askedAfter: 30,
      },
    ])
    expect(reportComparisonSchema.safeParse(c).success).toBe(true)
  })

  it('keeps the same rule: inside the margin is about the same, and under 20 answers a month is too few', () => {
    const same = compareReports(
      report('a', { engines: [gemini(repeated(6))] }),
      report('b', { engines: [gemini(repeated(9))] }),
    )
    expect(same.engines?.[0]?.aiNamedChange).toBe('about_the_same')
    const few = compareReports(
      report('a', { engines: [gemini(repeated(3).slice(0, 6))] }),
      report('b', { engines: [gemini(repeated(15))] }),
    )
    expect(few.engines?.[0]).toMatchObject({ askedBefore: 18, aiNamedChange: 'too_few' })
  })

  it('has no answers before when the earlier report did not ask the engine', () => {
    const c = compareReports(
      report('a', { probes: repeated(3) }),
      report('b', { engines: [gemini(repeated(15))] }),
    )
    expect(c.engines?.[0]).toMatchObject({ askedBefore: 0, aiNamedBefore: 0, aiNamedChange: 'too_few' })
  })

  it('leaves the engines out when the later report has none, so an older comparison reads as before', () => {
    const c = compareReports(report('a', { engines: [gemini(repeated(3))] }), report('b'))
    expect('engines' in c).toBe(false)
  })
})
