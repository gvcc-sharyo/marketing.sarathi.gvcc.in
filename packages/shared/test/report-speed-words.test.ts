import { describe, expect, it } from 'vitest'
import { speedWord, speedWords } from '../src/index.ts'

// The dashboard's copy (apps/dashboard/test/speed-block.test.tsx) holds the same cases.
describe('speedWords', () => {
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

  it('a full reading without real-visitor data: the score, three plain lines and the too-little-data sentence', () => {
    expect(
      speedWords({ mobile: 42, status: 'ok', lcpMs: 5234, cls: 0.31, tbtMs: 845, field: null, note: null }),
    ).toEqual({
      verdict: '42 out of 100: Slow',
      lines: [
        'The main part of the page appears after 5.2 seconds. Under 2.5 seconds is good.',
        'Scripts keep the page from answering a tap for 0.8 seconds while it loads. Under 0.2 seconds is good.',
        'The page jumps about while it loads.',
        "Google has too little data from real visitors to this site yet, so these numbers come from Google's own test on a phone.",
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

  it('says plainly when speed could not be read, with the note', () => {
    expect(speedWords({ mobile: null, status: 'not_set_up', note: 'Turned away.' })).toEqual({
      verdict: null,
      lines: [
        "Phone speed was not measured this time: Google's speed check could not be used.",
        'Turned away.',
      ],
    })
    expect(speedWords({ mobile: null, status: 'unavailable', note: null })).toEqual({
      verdict: null,
      lines: ['Phone speed could not be measured this time.'],
    })
  })

  it('reads a report from before the fuller check: the score alone, or not measured', () => {
    expect(speedWords({ mobile: 72 })).toEqual({ verdict: '72 out of 100: Needs work', lines: [] })
    expect(speedWords({ mobile: null })).toEqual({
      verdict: null,
      lines: ['Phone speed was not measured for this report.'],
    })
  })
})
