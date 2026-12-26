import type { Finding, ProbeResult, ReportComparison } from './schema.ts'

// One ready report as the comparison reads it. Plain data, so the comparison needs no database and no model.
export interface ComparedReport {
  id: string
  createdAt: string
  score: number | null
  findings: Finding[]
  probes: ProbeResult[]
}

const note = (f: Finding) => ({ id: f.id, severity: f.severity, title: f.title })

// The questions an AI assistant could answer: one that could not be asked says nothing either way.
const measured = (probes: ProbeResult[]) => probes.filter((p) => !p.notMeasured)

// What changed between two ready reports of one business. Decided in code, never by a model: a finding is fixed when
// the earlier report had it and the later does not, and new when it is the other way round.
export function compareReports(before: ComparedReport, after: ComparedReport): ReportComparison {
  const was = new Map(before.findings.map((f) => [f.id, f]))
  const now = new Map(after.findings.map((f) => [f.id, f]))
  const askedBefore = measured(before.probes)
  const askedAfter = measured(after.probes)
  const seenBefore = new Set(askedBefore.flatMap((p) => p.competitorsNamed))
  const competitorsSeen = [...new Set(askedAfter.flatMap((p) => p.competitorsNamed))].sort()
  const earlier = new Set(askedBefore.map((p) => p.question.trim().toLowerCase()))
  return {
    previousReportId: before.id,
    previousAt: before.createdAt,
    scoreChange: before.score !== null && after.score !== null ? after.score - before.score : null,
    fixed: before.findings.filter((f) => !now.has(f.id)).map(note),
    newlyBroken: after.findings.filter((f) => !was.has(f.id)).map(note),
    stillOpen: after.findings.filter((f) => was.has(f.id)).map(note),
    aiNamedBefore: askedBefore.filter((p) => p.named).length,
    aiNamedAfter: askedAfter.filter((p) => p.named).length,
    citedBefore: askedBefore.filter((p) => p.cited).length,
    citedAfter: askedAfter.filter((p) => p.cited).length,
    askedBefore: askedBefore.length,
    askedAfter: askedAfter.length,
    sameQuestions:
      askedAfter.length > 0 && askedAfter.every((p) => earlier.has(p.question.trim().toLowerCase())),
    competitorsSeen,
    newCompetitors: competitorsSeen.filter((c) => !seenBefore.has(c)),
  }
}
