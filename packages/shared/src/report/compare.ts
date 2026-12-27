import type { EngineResult, Finding, ProbeResult, ReportComparison } from './schema.ts'

// How many times each question is put to the assistant. One answer is a coin toss; repeating gives counts that are
// worth comparing. The worker repeats; the comparison and the screens read the counts.
export const PROBE_REPEATS = 3

// One ready report as the comparison reads it. Plain data, so the comparison needs no database and no model.
export interface ComparedReport {
  id: string
  createdAt: string
  score: number | null
  findings: Finding[]
  probes: ProbeResult[]
  // The second engines' answers (absent: none). Each is compared with the same engine's answers only.
  engines?: EngineResult[]
  // False when Google's phone-speed check gave no reading for this report (absent: treated as measured, as before).
  speedMeasured?: boolean
}

// Findings whose rule was removed: they stay readable on a stored report but are left out of a comparison, so a
// retired check never shows as "fixed".
const RETIRED = new Set(['no_llms_txt'])
const live = (findings: Finding[]) => findings.filter((f) => !RETIRED.has(f.id))
// A month with no speed reading has no speed findings because nothing was measured, not because the page got
// faster: when either report lacks a reading, the speed findings are left out of the comparison on both sides.
const isSpeed = (f: Finding) => f.id.startsWith('speed_')

const note = (f: Finding) => ({ id: f.id, severity: f.severity, title: f.title })

// Answers, not questions: the answers measured, how many named the business and how many cited its site. A report
// from before repeats has one answer per question.
export function answerCounts(probes: ProbeResult[]): { asked: number; named: number; cited: number } {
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

// Fewer answers than this in either month cannot tell a real move from chance.
const MIN_ANSWERS = 20

// A simple, cautious test of two shares: the move is real only when it is bigger than 1.96 standard errors of the
// difference (about a 95 percent margin), using the shares of both months pooled.
export function namedChange(
  before: { asked: number; named: number },
  after: { asked: number; named: number },
): ReportComparison['aiNamedChange'] {
  if (before.asked < MIN_ANSWERS || after.asked < MIN_ANSWERS) return 'too_few'
  const p1 = before.named / before.asked
  const p2 = after.named / after.asked
  const pooled = (before.named + after.named) / (before.asked + after.asked)
  const margin = 1.96 * Math.sqrt(pooled * (1 - pooled) * (1 / before.asked + 1 / after.asked))
  const move = p2 - p1
  if (Math.abs(move) <= margin) return 'about_the_same'
  return move > 0 ? 'more' : 'fewer'
}

// What changed between two ready reports of one business. Decided in code, never by a model: a finding is fixed when
// the earlier report had it and the later does not, and new when it is the other way round.
export function compareReports(before: ComparedReport, after: ComparedReport): ReportComparison {
  const bothSpeed = before.speedMeasured !== false && after.speedMeasured !== false
  const beforeFindings = live(before.findings).filter((f) => bothSpeed || !isSpeed(f))
  const afterFindings = live(after.findings).filter((f) => bothSpeed || !isSpeed(f))
  const was = new Map(beforeFindings.map((f) => [f.id, f]))
  const now = new Map(afterFindings.map((f) => [f.id, f]))
  const askedBefore = before.probes.filter((p) => !p.notMeasured)
  const askedAfter = after.probes.filter((p) => !p.notMeasured)
  const countsBefore = answerCounts(before.probes)
  const countsAfter = answerCounts(after.probes)
  const seenBefore = new Set(askedBefore.flatMap((p) => p.competitorsNamed))
  const competitorsSeen = [...new Set(askedAfter.flatMap((p) => p.competitorsNamed))].sort()
  const earlier = new Set(askedBefore.map((p) => p.question.trim().toLowerCase()))
  return {
    previousReportId: before.id,
    previousAt: before.createdAt,
    scoreChange: before.score !== null && after.score !== null ? after.score - before.score : null,
    fixed: beforeFindings.filter((f) => !now.has(f.id)).map(note),
    newlyBroken: afterFindings.filter((f) => !was.has(f.id)).map(note),
    stillOpen: afterFindings.filter((f) => was.has(f.id)).map(note),
    aiNamedChange: namedChange(countsBefore, countsAfter),
    aiNamedBefore: countsBefore.named,
    aiNamedAfter: countsAfter.named,
    citedBefore: countsBefore.cited,
    citedAfter: countsAfter.cited,
    askedBefore: countsBefore.asked,
    askedAfter: countsAfter.asked,
    sameQuestions:
      askedAfter.length > 0 && askedAfter.every((p) => earlier.has(p.question.trim().toLowerCase())),
    competitorsSeen,
    newCompetitors: competitorsSeen.filter((c) => !seenBefore.has(c)),
    ...(after.engines && after.engines.length > 0
      ? { engines: after.engines.map((now) => engineChange(before.engines ?? [], now)) }
      : {}),
  }
}

// One engine's month against the same engine's month before: its answers are never added to Claude's or another
// engine's, and the same margin and the same 20-answer minimum apply. An engine the earlier report did not ask has
// no answers before, so its move is 'too_few'.
function engineChange(
  before: EngineResult[],
  now: EngineResult,
): NonNullable<ReportComparison['engines']>[number] {
  const was = before.find((e) => e.engine === now.engine)
  const countsBefore = answerCounts(was?.probes ?? [])
  const countsAfter = answerCounts(now.probes)
  return {
    engine: now.engine,
    aiNamedChange: namedChange(countsBefore, countsAfter),
    aiNamedBefore: countsBefore.named,
    aiNamedAfter: countsAfter.named,
    citedBefore: countsBefore.cited,
    citedAfter: countsAfter.cited,
    askedBefore: countsBefore.asked,
    askedAfter: countsAfter.asked,
  }
}
