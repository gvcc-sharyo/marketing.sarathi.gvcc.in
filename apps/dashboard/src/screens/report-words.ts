// The plain words of the website report screens. Nothing here promises a result.
import type { z } from 'zod'
import type { reportReply, reportStage } from '../api/schemas'

export type Stage = z.infer<typeof reportStage>
type Report = z.infer<typeof reportReply>

export const SEVERITY_WORD = { high: 'High', medium: 'Medium', low: 'Low' } as const
// A shape beside the word, so severity never rests on colour.
export const SEVERITY_ICON = { high: '▲', medium: '◆', low: '●' } as const

export const STAGES: { id: Stage; label: (r: Report) => string }[] = [
  { id: 'read', label: () => 'Read the site' },
  { id: 'measure', label: () => 'Measured the pages' },
  { id: 'ask', label: () => 'Asked questions an AI assistant gets' },
  { id: 'write', label: () => 'Wrote the report' },
]

export interface StageLine {
  id: Stage
  label: string
  state: 'done' | 'active' | 'waiting'
  detail: string | null
}

// The four real stages: those before the current one are done, the current one shows how far it is.
export function stageLines(report: Report): StageLine[] {
  const at =
    report.state === 'queued' || !report.progress
      ? -1
      : STAGES.findIndex((s) => s.id === report.progress!.stage)
  return STAGES.map((stage, i) => {
    const state = i < at ? 'done' : i === at ? 'active' : 'waiting'
    const p = report.progress
    const detail =
      state === 'active' && p && p.of > 0 && (stage.id === 'ask' || p.done > 0)
        ? `${p.done} of ${p.of}`
        : null
    return { id: stage.id, label: stage.label(report), state, detail }
  })
}

// The sentence that always stands beside the score.
export function scoreSentence(score: number | null): string {
  if (score === null) return 'The site could not be scored.'
  if (score >= 85) return 'The site is in good shape. Only small things are left to fix.'
  if (score >= 60) return 'The site works, but the fixes below will help people and search engines find it.'
  return 'The site has problems that are costing it visitors. Start with the first fixes below.'
}

// The word beside the score on the report and the list. The bands are the same as scoreSentence's, so the word and
// the sentence never disagree: 85 and up leaves only small fixes, 60 to 84 works but loses findability, below 60 has
// problems that cost visitors.
export const HEALTH_BANDS = { strong: 85, needsWork: 60 } as const
export type HealthWord = 'Strong' | 'Needs work' | 'Weak'
export function healthWord(score: number): HealthWord {
  if (score >= HEALTH_BANDS.strong) return 'Strong'
  if (score >= HEALTH_BANDS.needsWork) return 'Needs work'
  return 'Weak'
}
// The tag colour of each word; the word itself is always printed, so the colour only helps.
export const HEALTH_TAG: Record<HealthWord, 'ok' | 'warn' | 'danger'> = {
  Strong: 'ok',
  'Needs work': 'warn',
  Weak: 'danger',
}

// The one sentence on run-to-run noise beside the AI count.
export const AI_NOISE_NOTE =
  'AI answers vary from run to run, so take this count as a guide, not an exact figure.'

export function citedSentence(cited: number, asked: number): string {
  return `Your website was cited in ${cited} of ${asked}.`
}

// A short bold title for a finding. Most rule titles are already one short sentence; the few long ones get a short
// title here, keyed by the rule id. Anything else (an unknown or an old finding) falls back to its first sentence.
const SHORT_TITLE: Record<string, string> = {
  ai_cannot_read_pages: 'Your pages look empty to AI assistants',
  no_structured_data: 'Search engines cannot read your business details',
  ai_crawlers_blocked: 'Your robots.txt blocks AI crawlers',
}
export function shortTitle(finding: { id: string; title: string }): string {
  const mapped = SHORT_TITLE[finding.id]
  if (mapped) return mapped
  const first = finding.title.split(/(?<=[.!?])\s+/)[0] ?? finding.title
  return first.replace(/[.!?]$/, '')
}

const sentencesOf = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s !== '')

// The summary the report agent wrote, without the sentences that only repeat a figure the headline cards already
// show (the score out of 100, or "named in X of N"). The other sentences are printed exactly as written.
export function summaryWithoutRepeats(
  summary: string,
  score: number | null,
  totals: { named: number; asked: number },
): string {
  const sayScore =
    score === null ? null : new RegExp(`\\b${score}\\b[^.!?]*\\b100\\b|\\bscore[^.!?]*\\b${score}\\b`, 'i')
  const sayNamed = totals.asked > 0 ? new RegExp(`\\b${totals.named} of ${totals.asked}\\b`) : null
  return sentencesOf(summary)
    .filter((s) => !(sayScore?.test(s) ?? false) && !(sayNamed?.test(s) ?? false))
    .join(' ')
}

export const NOTHING_CHANGED = 'The same findings as last time: none fixed, none new.'

// Who an answer named instead of the business: the competitors the owner gave first, then other sites, no repeats.
export function namedInstead(probe: { competitorsNamed: string[]; otherDomains: string[] }): {
  name: string
  competitor: boolean
}[] {
  const seen = new Set<string>()
  const out: { name: string; competitor: boolean }[] = []
  for (const [list, competitor] of [
    [probe.competitorsNamed, true],
    [probe.otherDomains, false],
  ] as const) {
    for (const name of list) {
      if (seen.has(name)) continue
      seen.add(name)
      out.push({ name, competitor })
    }
  }
  return out.slice(0, 5)
}
export const NONE_NAMED = 'None named'

// The report list: what "Partial" means, in one line.
export const PARTIAL_EXPLAINED = 'Some checks were not finished. The report says which.'

// Report dates are shown in India time, whatever the reader's computer is set to.
export function formatIst(iso: string): string {
  const at = new Date(iso).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
  return `${at} IST`
}

// "16 Nov", by the day in India.
export const dayMonth = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

export const SCORE_ARROW = { up: '▲', down: '▼' } as const

export const OWNER_PANEL_NOTE = 'Only you see this. Customers see the report without it.'
export const removedNotice = (question: string): string =>
  question.trim() === '' ? 'Removed an empty question.' : `Removed “${question.trim()}”.`

export function visibilitySentence(named: number, asked: number): string {
  if (asked === 0) return 'AI answers were not measured for this report.'
  return `You were named in ${named} of ${asked} AI answers.`
}

// Answers, not questions: each question is asked several times on a newer report, once on an older one.
export function answerTotals(probes: Report['probes']): { asked: number; named: number; cited: number } {
  let asked = 0
  let named = 0
  let cited = 0
  for (const p of probes) {
    if (p.notMeasured) continue
    asked += p.timesAsked ?? 1
    named += p.timesNamed ?? (p.named ? 1 : 0)
    cited += p.timesCited ?? (p.cited ? 1 : 0)
  }
  return { asked, named, cited }
}

// The cell for one question: "2 of 3" on a repeated question, Yes or No on an older report.
export function countCell(times: number | undefined, asked: number | undefined, yes: boolean): string {
  if (asked === undefined || asked <= 1) return yes ? 'Yes' : 'No'
  return `${times ?? (yes ? 1 : 0)} of ${asked}`
}

export const NAMED_CHANGE_WORDS = {
  more: 'More answers name you than last time, by more than chance explains.',
  fewer: 'Fewer answers name you than last time, by more than chance explains.',
  about_the_same: 'About the same as last time. AI answers vary from run to run.',
  too_few: 'Too few answers to say whether this changed. AI answers vary from run to run.',
} as const

export function changeWords(change: number | null): string | null {
  if (change === null || change === 0) return null
  return `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} since the report before`
}

// "Since last month" when the report before is about a month old, else plainly "since the last check".
export function sinceTitle(previousAt: string, now: string): string {
  const days = (Date.parse(now) - Date.parse(previousAt)) / 86_400_000
  return days >= 20 && days <= 45 ? 'Since last month' : 'Since the last check'
}

export function namedWords(after: number, before: number, askedAfter: number, askedBefore: number): string {
  if (askedAfter === 0) return 'AI answers were not measured this time.'
  const now = `Named in ${after} of ${askedAfter} answers`
  return askedBefore === 0 ? `${now}.` : `${now} (was ${before} of ${askedBefore}).`
}

export const CHECKED_MONTHLY = 'We check your website every month and show what changed.'
export const SAME_QUESTIONS_NOTE = 'The questions are the same as last time, so the counts can be compared.'
export const REPEAT_NOTE =
  'Each question is asked three times, because the answers differ from one run to the next.'
export const NEW_QUESTIONS_NOTE =
  'Some questions are different from last time, so take the counts as a rough guide.'

const STAGE_NAME: Record<Stage, string> = {
  read: 'reading the site',
  measure: 'measuring the pages',
  ask: 'asking the AI assistant',
  write: 'writing the report',
}

export function failureLine(failure: NonNullable<Report['failure']>): string {
  return `The report stopped while ${STAGE_NAME[failure.stage]}. ${failure.message}`
}

// Gemini, the second engine: the platform owner's eyes only, in plain words.
type Engine = NonNullable<Report['engines']>[number]
export const GEMINI_OWNER_ONLY =
  'Only you see this part. Customers do not see Gemini until you decide to show it.'
export const GEMINI_STAND_IN_NOTE =
  'Gemini here is asked through Google’s API with Google Search. That is a close stand-in for the Gemini app, not an exact copy: the app can answer differently.'

// One plain sentence when Gemini did not answer every question; null when it did.
export function engineStatusSentence(engine: Engine): string | null {
  const some = engine.probes.length > 0
  switch (engine.status) {
    case 'ok':
      return null
    case 'not_set_up':
      return 'Gemini was not checked this time: it is not set up yet.'
    case 'unavailable':
      return some
        ? 'Gemini answered only some questions this time: it stopped answering.'
        : 'Gemini was not checked this time: it was not available.'
    case 'cost_limit':
      return some
        ? 'Gemini answered only some questions this time: it reached its cost limit.'
        : 'Gemini was not checked this time: it reached its cost limit.'
  }
}

// Claude's and Gemini's counts side by side, never added together.
export function enginesSentence(
  claude: { named: number; asked: number },
  gemini: { named: number; asked: number },
): string | null {
  if (gemini.asked === 0) return null
  const geminiPart = `${gemini.named} of ${gemini.asked} Gemini answers`
  if (claude.asked === 0) return `Named in ${geminiPart}.`
  return `Named in ${claude.named} of ${claude.asked} Claude answers and ${geminiPart}.`
}

export const LEAVE_NOTE = 'You can leave this page; the report keeps going.'
export const METHOD_NOTE =
  'AI answers come from Claude with web search. Search results change: this is a snapshot, not a promise. “Named” means the answer says your business name; “cited” means the answer links to your website.'
export const NO_REPORTS = 'No report yet. Run one to see how findable this site is.'
export const KEEP_ONE_QUESTION = 'Keep at least one question to run again.'
export const ADDRESS_ERROR = 'That address does not start with https:// or http://'
export const MAX_QUESTIONS = 15
export const POLL_MS = 5000
export const isOpen = (state: Report['state']): boolean => state === 'queued' || state === 'running'
