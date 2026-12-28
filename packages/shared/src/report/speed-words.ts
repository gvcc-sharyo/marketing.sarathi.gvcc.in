import { SPEED } from './rules.ts'
import type { SpeedMeasurement } from './schema.ts'

// The phone-speed block of the report, in plain words, for the PDF. The dashboard keeps a copy
// (apps/dashboard/src/screens/speed-words.ts: it does not depend on @mkt/shared, R33); keep the two in step.
export const SPEED_HEADING = 'How fast it loads on a phone'

export interface SpeedWords {
  // "72 out of 100: Needs work", or null when there is no score.
  verdict: string | null
  lines: string[]
}

const seconds = (ms: number): string => String(Math.round(ms / 100) / 10)
const FIELD_WORD = { fast: 'fast', average: 'about average', slow: 'slow' } as const

export function speedWord(score: number): 'Fast' | 'Needs work' | 'Slow' {
  return score >= SPEED.fastFrom ? 'Fast' : score >= SPEED.slowBelow ? 'Needs work' : 'Slow'
}

export function speedWords(speed: SpeedMeasurement): SpeedWords {
  const note = speed.note?.trim() ? [speed.note.trim()] : []
  if (speed.mobile === null) {
    if (speed.status === 'not_set_up')
      return {
        verdict: null,
        lines: ["Phone speed was not measured this time: Google's speed check could not be used.", ...note],
      }
    if (speed.status === 'unavailable')
      return { verdict: null, lines: ['Phone speed could not be measured this time.', ...note] }
    // A report from before the fuller check has no status: it was simply not measured.
    return { verdict: null, lines: ['Phone speed was not measured for this report.'] }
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
      speed.cls < SPEED.clsSettledBelow
        ? 'The page stays still while it loads.'
        : speed.cls <= SPEED.clsJumpsAbove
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
  return { verdict: `${speed.mobile} out of 100: ${speedWord(speed.mobile)}`, lines }
}
