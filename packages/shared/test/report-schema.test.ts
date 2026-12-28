import { describe, expect, it } from 'vitest'
import {
  competitorDomain,
  isMostlyEnglish,
  questionListSchema,
  reportInputSchema,
  reportJobInputSchema,
  reportResultSchema,
  reportViewSchema,
  siteMeasurementsSchema,
  speedMeasurementSchema,
} from '../src/index.ts'

const base = { siteUrl: 'https://example.com', businessName: 'Example', otherNames: [], competitors: [] }
const firstMessage = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? null : (r.error?.issues[0]?.message ?? null)

describe('reportInputSchema', () => {
  it('accepts a plain input', () => {
    expect(reportInputSchema.safeParse(base).success).toBe(true)
  })

  it('refuses an address without a scheme, in plain words', () => {
    const r = reportInputSchema.safeParse({ ...base, siteUrl: 'example.com' })
    expect(firstMessage(r)).toBe('That address does not start with https:// or http://')
  })

  it('reduces a competitor given as an address to a bare domain', () => {
    const clean = (c: string) => {
      const r = reportInputSchema.safeParse({ ...base, competitors: [c] })
      return r.success ? r.data.competitors[0] : null
    }
    expect(clean('a.com/x')).toBe('a.com')
    expect(clean('https://a.com')).toBe('a.com')
    expect(clean('https://www.juvilit.com/')).toBe('juvilit.com')
    expect(clean('https://www.dyrect.co/')).toBe('dyrect.co')
    expect(clean('https://www.claimlane.com')).toBe('claimlane.com')
    expect(clean('HTTP://WWW.Example.com:8080/a/b?x=1#y')).toBe('example.com')
    expect(clean('user@site.com')).toBe('site.com')
    expect(clean('  Rival.IN  ')).toBe('rival.in')
    expect(clean('b.co.in')).toBe('b.co.in')
    expect(competitorDomain('https://user:pw@www.a.com:81/p')).toBe('a.com')
  })

  it('still refuses what is not a domain once cleaned, with the same words', () => {
    for (const c of ['not a domain', 'a', 'localhost', '', 'https://', 'https://www.']) {
      const r = reportInputSchema.safeParse({ ...base, competitors: [c] })
      expect(firstMessage(r)).toBe('Give a competitor as a domain, like example.com')
    }
    expect(reportInputSchema.safeParse({ ...base, competitors: [5] }).success).toBe(false)
    expect(reportInputSchema.safeParse({ ...base, competitors: ['a.com', 'b.co.in', 'c.org'] }).success).toBe(
      true,
    )
  })

  it('refuses a fourth competitor, a sixth other name and unknown fields', () => {
    expect(
      reportInputSchema.safeParse({ ...base, competitors: ['a.com', 'b.com', 'c.com', 'd.com'] }).success,
    ).toBe(false)
    expect(reportInputSchema.safeParse({ ...base, otherNames: ['a', 'b', 'c', 'd', 'e', 'f'] }).success).toBe(
      false,
    )
    expect(reportInputSchema.safeParse({ ...base, extra: 1 }).success).toBe(false)
  })
})

describe('questionListSchema', () => {
  it('refuses an empty list, 16 questions, a 201-character question and duplicates', () => {
    expect(questionListSchema.safeParse([]).success).toBe(false)
    expect(questionListSchema.safeParse(Array.from({ length: 16 }, (_, i) => `Question ${i}?`)).success).toBe(
      false,
    )
    expect(questionListSchema.safeParse(['x'.repeat(201)]).success).toBe(false)
    expect(questionListSchema.safeParse(['Best shop?', ' best SHOP? ']).success).toBe(false)
  })

  it('accepts and trims a normal list', () => {
    const r = questionListSchema.parse(['  Best PPF in Pune?  ', 'How to choose a PPF installer?'])
    expect(r[0]).toBe('Best PPF in Pune?')
  })
})

describe('isMostlyEnglish', () => {
  it('is false for Devanagari body text with lang hi', () => {
    expect(
      isMostlyEnglish([{ lang: 'hi', text: 'हमारी दुकान में आपका स्वागत है। ताज़ा सब्ज़ियाँ और फल।' }]),
    ).toBe(false)
  })
  it('is false for a Devanagari page that declares no language', () => {
    expect(
      isMostlyEnglish([{ lang: null, text: 'हमारी दुकान में आपका स्वागत है। ताज़ा सब्ज़ियाँ और फल।' }]),
    ).toBe(false)
  })
  it('is true for an English page with no lang, and for en-IN', () => {
    expect(isMostlyEnglish([{ lang: null, text: 'Fresh organic vegetables delivered to your door.' }])).toBe(
      true,
    )
    expect(isMostlyEnglish([{ lang: 'en-IN', text: 'Fresh organic vegetables delivered.' }])).toBe(true)
  })
  it('is true when there is no text to judge, so a script-built page is not wrongly refused', () => {
    expect(isMostlyEnglish([{ lang: null, text: '' }])).toBe(true)
  })
})

describe('reportResultSchema', () => {
  it('accepts a failure result with nothing else', () => {
    const r = reportResultSchema.safeParse({
      measurements: null,
      findings: [],
      score: null,
      questions: [],
      probes: [],
      summary: null,
      partial: false,
      partialReasons: [],
      failure: { stage: 'read', code: 'unreachable', message: 'We could not reach that website.' },
    })
    expect(r.success).toBe(true)
  })

  const ready = {
    measurements: null,
    findings: [],
    score: null,
    questions: ['Best film?'],
    probes: [],
    summary: null,
    partial: false,
    partialReasons: [],
    failure: null,
  }

  it('reads an older result without engines as having none', () => {
    const r = reportResultSchema.parse(ready)
    expect(r.engines).toEqual([])
  })

  it('accepts a Gemini engine with its own answers, and refuses an unknown engine or status', () => {
    const engine = {
      engine: 'gemini',
      model: 'gemini-3.5-flash-lite',
      status: 'cost_limit',
      note: 'The Gemini cost limit was reached after 4 of 10 questions.',
      probes: [],
    }
    expect(reportResultSchema.safeParse({ ...ready, engines: [engine] }).success).toBe(true)
    expect(
      reportResultSchema.safeParse({ ...ready, engines: [{ ...engine, engine: 'chatgpt' }] }).success,
    ).toBe(false)
    expect(
      reportResultSchema.safeParse({ ...ready, engines: [{ ...engine, status: 'broken' }] }).success,
    ).toBe(false)
  })
})

describe('reportJobInputSchema and reportViewSchema', () => {
  const job = {
    reportId: '7a1b2c3d-0000-4000-8000-0000000000a1',
    input: base,
    reuse: null,
    questions: null,
    ceilingUsdMicros: '2000000',
    prices: {},
  }
  it('takes a job with or without the second engine, and only a gemini- model for it', () => {
    expect(reportJobInputSchema.safeParse(job).success).toBe(true)
    const gemini = { model: 'gemini-3.5-flash-lite', ceilingUsdMicros: '1250000' }
    expect(reportJobInputSchema.safeParse({ ...job, gemini }).success).toBe(true)
    expect(
      reportJobInputSchema.safeParse({ ...job, gemini: { ...gemini, model: 'claude-sonnet-5-5' } }).success,
    ).toBe(false)
  })

  it('a view without engines (what a customer gets) is still a view', () => {
    const view = {
      id: '7a1b2c3d-0000-4000-8000-0000000000a1',
      state: 'ready',
      siteUrl: 'https://example.com',
      businessName: 'Example',
      otherNames: [],
      place: null,
      competitors: [],
      rerunOf: null,
      progress: null,
      measurements: null,
      findings: [],
      questions: [],
      probes: [],
      summary: null,
      score: null,
      scoreChange: null,
      comparison: null,
      source: 'owner',
      partial: false,
      partialReasons: [],
      failure: null,
      createdAt: '2026-12-16T10:03:00.000Z',
      finishedAt: null,
    }
    expect(reportViewSchema.safeParse(view).success).toBe(true)
  })
})

describe('speedMeasurementSchema', () => {
  const measurements = (speed: unknown) => ({
    measuredAt: '2026-12-16T10:00:00.000Z',
    host: 'example.com',
    pagesRead: 1,
    pages: [],
    robots: { present: true, blocksSite: false, blocksAiCrawlers: [] },
    sitemap: { present: true, urls: 1 },
    llmsTxt: false,
    https: { redirects: true },
    foreignRedirect: null,
    duplicateTitleUrls: [],
    brokenLinks: [],
    speed,
  })

  it('still reads the measurements of a report from before the fuller check, unchanged', () => {
    for (const speed of [{ mobile: null }, { mobile: 72 }]) {
      const r = siteMeasurementsSchema.safeParse(measurements(speed))
      expect(r.success).toBe(true)
      expect(r.data?.speed).toEqual(speed)
    }
  })

  it('takes the full reading, and a skipped one with its status and note', () => {
    const full = {
      mobile: 42,
      status: 'ok',
      lcpMs: 5235,
      cls: 0.312,
      tbtMs: 845,
      field: { overall: 'slow', lcp: 'slow', inp: null, cls: 'average', wholeSite: true },
      note: null,
    }
    expect(siteMeasurementsSchema.safeParse(measurements(full)).success).toBe(true)
    expect(
      speedMeasurementSchema.safeParse({
        mobile: null,
        status: 'not_set_up',
        field: null,
        note: 'Turned away.',
      }).success,
    ).toBe(true)
  })

  it('refuses an unknown status or category, a number out of range and an unknown field', () => {
    expect(speedMeasurementSchema.safeParse({ mobile: 50, status: 'maybe' }).success).toBe(false)
    expect(speedMeasurementSchema.safeParse({ mobile: 101 }).success).toBe(false)
    expect(speedMeasurementSchema.safeParse({ mobile: 50, lcpMs: -1 }).success).toBe(false)
    expect(speedMeasurementSchema.safeParse({ mobile: 50, lcpMs: 1.5 }).success).toBe(false)
    expect(
      speedMeasurementSchema.safeParse({
        mobile: 50,
        field: { overall: 'quick', lcp: null, inp: null, cls: null, wholeSite: false },
      }).success,
    ).toBe(false)
    expect(speedMeasurementSchema.safeParse({ mobile: 50, key: 'x' }).success).toBe(false)
    expect(speedMeasurementSchema.safeParse({ mobile: 50, note: 'x'.repeat(301) }).success).toBe(false)
  })
})
