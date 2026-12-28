// The phone-speed block of the website report, in plain words. A copy of packages/shared/src/report/speed-words.ts
// (the dashboard does not depend on @mkt/shared, R33): keep the two in step; the tests hold the same cases.
import { z } from 'zod'

export const SPEED_HEADING = 'How fast it loads on a phone'

const category = z.enum(['fast', 'average', 'slow']).nullable()

// The speed part of a report's measurements. Everything after `mobile` is absent on a report from before the fuller
// speed check.
export const reportSpeed = z.looseObject({
  mobile: z.number().nullable(),
  status: z.enum(['ok', 'not_set_up', 'unavailable']).optional(),
  lcpMs: z.number().nullable().optional(),
  cls: z.number().nullable().optional(),
  tbtMs: z.number().nullable().optional(),
  field: z
    .looseObject({ overall: category, lcp: category, inp: category, cls: category, wholeSite: z.boolean() })
    .nullable()
    .optional(),
  note: z.string().nullable().optional(),
})
export type ReportSpeed = z.infer<typeof reportSpeed>

export interface SpeedWords {
  score: number | null
  word: 'Fast' | 'Needs work' | 'Slow' | null
  lines: string[]
}

const seconds = (ms: number): string => String(Math.round(ms / 100) / 10)
const FIELD_WORD = { fast: 'fast', average: 'about average', slow: 'slow' } as const

export function speedWord(score: number): 'Fast' | 'Needs work' | 'Slow' {
  return score >= 90 ? 'Fast' : score >= 50 ? 'Needs work' : 'Slow'
}

export function speedWords(speed: ReportSpeed): SpeedWords {
  const note = speed.note?.trim() ? [speed.note.trim()] : []
  if (speed.mobile === null) {
    const none = { score: null, word: null }
    if (speed.status === 'not_set_up')
      return {
        ...none,
        lines: ["Phone speed was not measured this time: Google's speed check could not be used.", ...note],
      }
    if (speed.status === 'unavailable')
      return { ...none, lines: ['Phone speed could not be measured this time.', ...note] }
    // A report from before the fuller check has no status: it was simply not measured.
    return { ...none, lines: ['Phone speed was not measured for this report.'] }
  }
  const lines: string[] = []
  if (speed.lcpMs != null)
    lines.push(
      `The main part of the page appears after ${seconds(speed.lcpMs)} seconds. Under 2.5 seconds is good.`,
    )
  if (speed.tbtMs != null)
    lines.push(
      `Scripts keep the page from answering a tap for ${seconds(speed.tbtMs)} seconds while it loads. Under 0.2 seconds is good.`,
    )
  if (speed.cls != null)
    lines.push(
      speed.cls < 0.1
        ? 'The page stays still while it loads.'
        : speed.cls <= 0.25
          ? 'The page moves a little while it loads.'
          : 'The page jumps about while it loads.',
    )
  // Only a report from the fuller check knows whether Google had real-visitor data.
  if (speed.status !== undefined) {
    const overall = speed.field?.overall ?? null
    lines.push(
      overall === null
        ? "Google has too little data from real visitors to this site yet, so these numbers come from Google's own test on a phone."
        : `Real visitors using Chrome over the last 28 days found ${speed.field?.wholeSite ? 'your site' : 'this page'} ${FIELD_WORD[overall]}.`,
    )
  }
  return { score: speed.mobile, word: speedWord(speed.mobile), lines }
}
