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

export interface WeekSummary {
  weekStart: string
  planned: number
  posted: number
  approved: number
}

const WEEKS_SHOWN = 6
const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const mondayOf = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))

// The last weeks in figures, newest first; a week with nothing planned and nothing approved is left out.
export async function weekSummaries(client: PoolClient, brandId: string, now: Date): Promise<WeekSummary[]> {
  const thisWeek = mondayOf(new Date(now.getTime() + IST_MS).toISOString().slice(0, 10))
  const first = addDays(thisWeek, -7 * (WEEKS_SHOWN - 1))
  const end = addDays(thisWeek, 7)

  const slots = await client.query<SlotRow>(
    `${SLOT_VIEW_SQL} where s.brand_id = $1 and s.day >= $2::date and s.day < $3::date`,
    [brandId, first, end],
  )
  const approvals = await client.query<{ day: string }>(
    `select (decided_at at time zone 'Asia/Kolkata')::date::text as day from app.approval
      where brand_id = $1 and decision = 'approved' and decided_at >= $2`,
    [brandId, new Date(Date.parse(`${first}T00:00:00Z`) - IST_MS)],
  )

  const weeks = new Map<string, WeekSummary>()
  const weekOf = (day: string): WeekSummary => {
    const weekStart = mondayOf(day)
    const found = weeks.get(weekStart) ?? { weekStart, planned: 0, posted: 0, approved: 0 }
    weeks.set(weekStart, found)
    return found
  }
  for (const row of slots.rows) {
    const { state } = viewOf(row)
    if (state === 'stopped' || state === 'rejected') continue
    const week = weekOf(row.day)
    week.planned += 1
    if (state === 'posted') week.posted += 1
  }
  for (const row of approvals.rows) if (row.day < end) weekOf(row.day).approved += 1
  return [...weeks.values()].sort((a, b) => b.weekStart.localeCompare(a.weekStart))
}
