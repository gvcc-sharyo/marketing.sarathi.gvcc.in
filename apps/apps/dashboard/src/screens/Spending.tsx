'use client'
import { useState } from 'react'
import { api } from '../api/client'
import { spendingReply } from '../api/schemas'
import { roleIn } from '../api/session'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { customerAgent } from './customer-agent-words'
import { formatRupees } from './customer-words'

// This month and the five before it, newest first, as YYYY-MM.
export function lastMonths(now: number): string[] {
  const d = new Date(now)
  const out: string[] = []
  for (let i = 0; i < 6; i += 1) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1))
    out.push(`${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const day = (iso: string) => SHORT.format(new Date(`${iso}T00:00:00Z`))

// What the agents' work cost, by the names a customer knows them by. The agents' work is included in the monthly
// fee; AI tools and ads, which cost extra, arrive with the slices that sell them.
export function Spending({ brandId, now = Date.now() }: { brandId: string; now?: number }) {
  const { session } = useShell()
  const role = roleIn(session, brandId)
  const mayUse = role === 'brand_admin' || role === 'owner'
  const months = lastMonths(now)
  const [month, setMonth] = useState(months[0]!)
  const loaded = useLoad(
    () =>
      mayUse
        ? api(
            spendingReply,
            'GET',
            `/brands/${brandId}/spending${month === months[0] ? '' : `?month=${month}`}`,
          )
        : Promise.resolve(null),
    `${brandId}:${month}:${mayUse}`,
  )
  if (!mayUse) {
    return (
      <main id="content" className="page">
        <Empty title="Only the person who manages this business can see spending." />
      </main>
    )
  }
  const byName = new Map<string, bigint>()
  if (loaded.state === 'ready' && loaded.data) {
    for (const row of loaded.data.agentWork.byAgent) {
      const known = customerAgent(row.agent)
      if (!known) continue
      byName.set(known.name, (byName.get(known.name) ?? 0n) + BigInt(row.cost.inrMicros))
    }
  }
  const rows = [...byName.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const total = rows.reduce((sum, [, v]) => sum + v, 0n)
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Spending</h1>
          <p>
            Your monthly fee is paid up front. It covers all your agents’ work. What costs extra, AI content
            and ads, is shown here when you use it.
          </p>
        </div>
        <label className="field">
          <span className="tiny muted">Month</span>
          <select
            id="spending-month"
            className="input"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      </div>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="your spending" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' && loaded.data ? (
        <>
          <section className="sec" aria-labelledby="h-fee">
            <div className="sec-head">
              <h2 id="h-fee">Your monthly fee</h2>
            </div>
            {loaded.data.fee.monthlyInrMicros ? (
              <p>
                <b>{formatRupees(loaded.data.fee.monthlyInrMicros)}</b>
                {loaded.data.fee.periodStart && loaded.data.fee.periodEnd
                  ? ` for ${day(loaded.data.fee.periodStart)} to ${day(loaded.data.fee.periodEnd)}.`
                  : '.'}{' '}
                All agent work is included.
              </p>
            ) : (
              <p className="muted">No fee yet. It appears here once a service is ordered.</p>
            )}
          </section>

          <section className="sec" aria-labelledby="h-work">
            <div className="sec-head">
              <h2 id="h-work">Where the agents’ work went</h2>
              <p>Included in your fee, never charged again.</p>
            </div>
            {rows.length === 0 ? (
              <Empty title="No agent work this month yet.">It appears here as your agents work.</Empty>
            ) : (
              <div className="panel">
                <ul className="list">
                  {rows.map(([name, value]) => (
                    <li key={name} className="wrap-row">
                      <div className="grow">
                        <b>{name}</b>
                      </div>
                      <span>{formatRupees(value.toString())}</span>
                      <span className="tag">Included in your fee</span>
                    </li>
                  ))}
                </ul>
                <p className="muted small pad">All agents: {formatRupees(total.toString())}.</p>
              </div>
            )}
          </section>

          <section className="sec" aria-labelledby="h-extra">
            <div className="sec-head">
              <h2 id="h-extra">What costs extra</h2>
            </div>
            <div className="panel">
              <ul className="list">
                <li className="wrap-row">
                  <div className="grow">
                    <b>AI tools</b>
                    <div className="muted small">
                      Designs and videos made with Canva, Runway or Higgsfield.
                    </div>
                  </div>
                  <span className="muted">Not used yet</span>
                </li>
                <li className="wrap-row">
                  <div className="grow">
                    <b>Ads</b>
                    <div className="muted small">Paid by you to the ad platform.</div>
                  </div>
                  <span className="muted">Not used yet</span>
                </li>
              </ul>
            </div>
          </section>
        </>
      ) : null}
    </main>
  )
}
