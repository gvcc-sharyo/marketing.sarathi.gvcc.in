import type { PoolClient } from '@mkt/db'
import { answerCounts, type Finding, type ProbeResult } from '@mkt/shared'
import { SLOT_VIEW_SQL, viewOf, type SlotRow } from '../content/slot-view.ts'

// The month in plain figures, for the business's own people: posts, the decisions taken, the website check and when
// the services renew. It only reads what is already recorded, and says nothing about money (that is Spending) or
// about visits and reach (nothing measures them yet).

const IST_MS = 5.5 * 3_600_000

export interface MonthSummary {
  month: string
  posts: { planned: number; posted: number; waiting: number }
  decisions: { approved: number; changesRequested: number; rejected: number }
  website: {
    reportId: string
    checkedAt: string
    score: number | null
    // Against the last check before this month; null when there is none to compare with.
    scoreChange: number | null
    asked: number
    named: number
    toFix: string[]
    openCount: number
    // The competitors on record that the answers named, most often first, out of this many questions answered.
    competitors: { name: string; questions: number }[]
    questions: number
  } | null
  renewsOn: string | null
}

const RANK = { high: 0, medium: 1, low: 2 }

export async function monthSummary(
  client: PoolClient,
  brandId: string,
  monthParam: string | undefined,
  now: Date,
): Promise<MonthSummary> {
  const month = monthParam ?? new Date(now.getTime() + IST_MS).toISOString().slice(0, 7)
  const year = Number(month.slice(0, 4))
  const number = Number(month.slice(5, 7))
  // The month's first moment in India, and the next one's.
  const from = new Date(Date.UTC(year, number - 1, 1) - IST_MS)
  const to = new Date(Date.UTC(year, number, 1) - IST_MS)

  const slots = await client.query<SlotRow>(
    `${SLOT_VIEW_SQL} where s.brand_id = $1 and to_char(s.day, 'YYYY-MM') = $2`,
    [brandId, month],
  )
  const states = slots.rows.map((row) => viewOf(row).state).filter((s) => s !== 'stopped' && s !== 'rejected')

  const decided = await client.query<{ decision: string; count: number }>(
    `select decision::text as decision, count(*)::int as count from app.approval
      where brand_id = $1 and decided_at >= $2 and decided_at < $3 group by decision`,
    [brandId, from, to],
  )
  const count = (decision: string): number => decided.rows.find((r) => r.decision === decision)?.count ?? 0

  const checks = await client.query<{
    id: string
    created_at: Date
    score: number | null
    probes: ProbeResult[] | null
    findings: Finding[] | null
  }>(
    `select id, created_at, score, probes, findings from app.site_report
      where brand_id = $1 and state = 'ready' and created_at < $2 order by created_at desc, id desc`,
    [brandId, to],
  )
  const latest = checks.rows.find((r) => r.created_at >= from)
  const before = checks.rows.find((r) => r.created_at < from && r.score !== null)
  let website: MonthSummary['website'] = null
  if (latest) {
    const findings = [...(latest.findings ?? [])].sort((a, b) => RANK[a.severity] - RANK[b.severity])
    const answers = answerCounts(latest.probes ?? [])
    const answered = (latest.probes ?? []).filter((p) => !p.notMeasured)
    const seen = new Map<string, number>()
    for (const probe of answered) {
      for (const name of new Set(probe.competitorsNamed)) seen.set(name, (seen.get(name) ?? 0) + 1)
    }
    website = {
      reportId: latest.id,
      checkedAt: latest.created_at.toISOString(),
      score: latest.score,
      scoreChange: latest.score !== null && before ? latest.score - before.score! : null,
      asked: answers.asked,
      named: answers.named,
      toFix: findings.slice(0, 3).map((f) => f.title),
      openCount: findings.length,
      competitors: [...seen]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([name, questions]) => ({ name, questions })),
      questions: answered.length,
    }
  }

  const renews = await client.query<{ day: string | null }>(
    `select min(period_end)::text as day from app.brand_service
      where brand_id = $1 and state <> 'ended' and period_end >= $2::date`,
    [brandId, new Date(now.getTime() + IST_MS).toISOString().slice(0, 10)],
  )

  return {
    month,
    posts: {
      planned: states.length,
      posted: states.filter((s) => s === 'posted').length,
      waiting: states.filter((s) => s === 'awaiting_approval').length,
    },
    decisions: {
      approved: count('approved'),
      changesRequested: count('changes_requested'),
      rejected: count('rejected'),
    },
    website,
    renewsOn: renews.rows[0]?.day ?? null,
  }
}
