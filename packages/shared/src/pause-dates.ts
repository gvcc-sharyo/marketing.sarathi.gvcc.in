import type { PlanSlot } from './content-plan.ts'

// "Pause dates" rules (safety rule kind pause_dates): free words from the owner, such as "Publish nothing on
// Tuesdays" or "Nothing from 24 to 26 December". The planner is plain code that picks days, so this reads the words it
// can and says out loud the ones it cannot (a rule is never guessed at). Pure.

const WEEKDAY_NAMES: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  tues: 2,
  tue: 2,
  wednesday: 3,
  thursday: 4,
  thurs: 4,
  thur: 4,
  thu: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
}
const WEEKDAY_WORDS = [...Object.keys(WEEKDAY_NAMES)].sort((a, b) => b.length - a.length).join('|')
const WEEKDAY_RE = new RegExp(`\\b(${WEEKDAY_WORDS}|sat|sun)(?:days?|s)?\\b`, 'gi')
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]
const MONTH_WORDS = [
  ...MONTHS,
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sept',
  'sep',
  'oct',
  'nov',
  'dec',
].join('|')
const monthNumber = (word: string): number => {
  const lower = word.toLowerCase()
  return MONTHS.findIndex((name) => name === lower || (lower.length >= 3 && name.startsWith(lower))) + 1
}

// A day with an optional year; a missing year means every year.
interface Part {
  year: number | null
  month: number
  day: number
}
const DAY_FIRST = `(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+(${MONTH_WORDS})\\b)?(?:,?\\s+(\\d{4}))?`
const ISO = '(\\d{4})-(\\d{2})-(\\d{2})'
const RANGE_JOIN = '\\s*(?:to|until|till|through|thru|-|–|—)\\s*'

const parsePart = (day: string, month: string, year: string | undefined): Part | null => {
  const m = monthNumber(month)
  const d = Number(day)
  if (m < 1 || d < 1 || d > 31) return null
  return { year: year ? Number(year) : null, month: m, day: d }
}
// Every date of the week the words rule out, plus the rules that name no day or date at all.
function readRule(text: string, days: readonly string[]): Set<string> | null {
  const found = new Set<string>()
  // A rule that turns the days around ("only on", "except") is not guessed at.
  if (/\b(only|except|apart from|other than|but not)\b/i.test(text)) return null
  let rest = text

  // ISO dates and ranges: 2026-12-09, 2026-12-09 to 2026-12-12.
  const iso = new RegExp(`${ISO}(?:${RANGE_JOIN}${ISO})?`, 'g')
  rest = rest.replace(iso, (_all, y1, m1, d1, y2, m2, d2) => {
    const from = `${y1}-${m1}-${d1}`
    const to = y2 ? `${y2}-${m2}-${d2}` : from
    for (const day of days) if (day >= from && day <= to) found.add(day)
    return ' '
  })

  // "9 December", "9th Dec 2026", "9-11 December", "9 Dec to 11 Dec", "December 9", "Dec 9 to Dec 11".
  const dayFirst = new RegExp(`${DAY_FIRST}(?:${RANGE_JOIN}${DAY_FIRST})?`, 'gi')
  rest = rest.replace(dayFirst, (all, d1, m1, y1, d2, m2, y2) => {
    const month1 = m1 ?? m2
    if (!month1) return all // a bare number is not a date
    const from = parsePart(d1, month1, y1 ?? y2)
    const to = d2 ? parsePart(d2, m2 ?? month1, y2 ?? y1) : from
    if (!from || !to) return all
    markRange(from, to, days, found)
    return ' '
  })
  const monthFirst = new RegExp(
    `\\b(${MONTH_WORDS})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?:${RANGE_JOIN}(?:(${MONTH_WORDS})\\s+)?(\\d{1,2})(?:st|nd|rd|th)?)?`,
    'gi',
  )
  rest = rest.replace(monthFirst, (_all, m1, d1, y1, m2, d2) => {
    const from = parsePart(d1, m1, y1)
    const to = d2 ? parsePart(d2, m2 ?? m1, y1) : from
    if (!from || !to) return _all
    markRange(from, to, days, found)
    return ' '
  })

  // Weekdays, and weekends.
  let named = false
  for (const match of rest.matchAll(WEEKDAY_RE)) {
    const word = match[1]!.toLowerCase()
    const weekday = word === 'sat' ? 6 : word === 'sun' ? 0 : WEEKDAY_NAMES[word]
    if (weekday === undefined) continue
    // "sat" and "sun" alone are common words: they count only with a capital ("Sat and Sun").
    if ((word === 'sat' || word === 'sun') && match[0][0] !== match[0][0]!.toUpperCase()) continue
    named = true
    for (const day of days) if (new Date(`${day}T00:00:00Z`).getUTCDay() === weekday) found.add(day)
  }
  if (/\bweekends?\b/i.test(rest)) {
    named = true
    for (const day of days) {
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
      if (weekday === 0 || weekday === 6) found.add(day)
    }
  }
  if (named || found.size > 0 || datesNamed(text)) return found
  return null
}

const datesNamed = (text: string): boolean =>
  new RegExp(
    `${ISO}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_WORDS})\\b|\\b(?:${MONTH_WORDS})\\s+\\d{1,2}\\b`,
    'i',
  ).test(text)

function markRange(from: Part, to: Part, days: readonly string[], found: Set<string>): void {
  const start = from.month * 100 + from.day
  const end = to.month * 100 + to.day
  for (const day of days) {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number]
    const key = m * 100 + d
    const inRange = start <= end ? key >= start && key <= end : key >= start || key <= end // over New Year
    if (inRange && (from.year === null || y >= from.year) && (to.year === null || y <= to.year))
      found.add(day)
  }
}

export interface PausedDays {
  paused: Set<string>
  // The rules whose words named no day or date it could read.
  unread: string[]
}

export function pausedDays(ruleTexts: readonly string[], days: readonly string[]): PausedDays {
  const paused = new Set<string>()
  const unread: string[] = []
  for (const text of ruleTexts) {
    const read = readRule(text, days)
    if (read === null) unread.push(text)
    else for (const day of read) paused.add(day)
  }
  return { paused, unread }
}

// Whether one day is paused by the owner's rules, and the rules whose words could not be read (a rule is never guessed at).
export function pausedOn(
  ruleTexts: readonly string[],
  day: string,
): { paused: boolean; unreadable: string[] } {
  const { paused, unread } = pausedDays(ruleTexts, [day])
  return { paused: paused.has(day), unreadable: unread }
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTH_NAMES = MONTHS.map((month) => month.charAt(0).toUpperCase() + month.slice(1))
const dayWords = (day: string): string => {
  const [, m, d] = day.split('-').map(Number) as [number, number, number]
  return `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${d} ${MONTH_NAMES[m - 1]}`
}
const channelWords = (channel: string): string => channel.charAt(0).toUpperCase() + channel.slice(1)

// The slots of a planned week with none on a day the owner's pause rules rule out (R95): a slot on a paused day goes
// to the nearest allowed working day of its week (Monday to Friday; a later day before an earlier one at equal
// distance) that holds no same post (channel and topic) already, or is left out when there is none. Each move or
// omission is said in plain words. Pure and deterministic: the same slots and rules always give the same answer.
export function respectPauseDates(
  slots: readonly PlanSlot[],
  weekDays: readonly string[],
  ruleTexts: readonly string[],
): { slots: PlanSlot[]; notes: string[] } {
  const { paused, unread } = pausedDays(ruleTexts, weekDays)
  const notes = unread.map(
    (text) =>
      `Your pause rule "${text}" could not be read as dates, so it was not applied. Check the days of this week yourself.`,
  )
  if (paused.size === 0) return { slots: [...slots], notes }
  const working = weekDays.slice(0, 5)
  const taken = new Set(
    slots.filter((s) => !paused.has(s.day)).map((s) => `${s.channel}|${s.day}|${s.topic}`),
  )
  const out: PlanSlot[] = []
  for (const slot of slots) {
    if (!paused.has(slot.day)) {
      out.push(slot)
      continue
    }
    const at = working.indexOf(slot.day)
    const candidates = working
      .map((day, index) => ({ day, distance: Math.abs(index - at), later: index > at }))
      .filter((c) => !paused.has(c.day) && !taken.has(`${slot.channel}|${c.day}|${slot.topic}`))
      .sort((a, b) => a.distance - b.distance || Number(b.later) - Number(a.later))
    const post = `${channelWords(slot.channel)} post about ${slot.topic}`
    const target = candidates[0]
    if (!target) {
      notes.push(`The ${post} was left out: every working day of the week is paused.`)
      continue
    }
    taken.add(`${slot.channel}|${target.day}|${slot.topic}`)
    out.push({ ...slot, day: target.day })
    notes.push(
      `The ${post} was moved from ${dayWords(slot.day)} to ${dayWords(target.day)} because of your pause rule.`,
    )
  }
  return { slots: out, notes }
}
