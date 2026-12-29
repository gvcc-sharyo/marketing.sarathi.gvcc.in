'use client'
import Link from 'next/link'
import { useState } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { monthSummaryReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { longDay } from './order/order-words'
import { lastMonths } from './Spending'

type Summary = z.infer<typeof monthSummaryReply>

const monthName = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

const moved = (change: number): string =>
  change === 0 ? 'unchanged' : `${change > 0 ? 'up' : 'down'} ${Math.abs(change)}`

// The month said in words, from the same figures as below it. A figure that is not there is not mentioned.
function inShort({ posts, website }: Summary): string {
  const out = [
    posts.planned === 0
      ? 'No posts were planned this month.'
      : `${posts.posted} of ${posts.planned} planned posts went out.`,
  ]
  if (!website) out.push('No website check was made this month.')
  else {
    if (website.score !== null) {
      const change = website.scoreChange === null ? '' : `, ${moved(website.scoreChange)}`
      out.push(`Your website scored ${website.score} out of 100${change}.`)
    }
    if (website.asked > 0)
      out.push(`AI assistants named you in ${website.named} of ${website.asked} answers.`)
  }
  return out.join(' ')
}

function Card({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="panel">
      <div className="small sub">{label}</div>
      <div className="v">{value}</div>
      {note ? <div className="small sub">{note}</div> : null}
    </div>
  )
}

// One month as a page: what went out, what was decided, what the website check found and when the services renew.
// Money is on Spending; visits and reach are not measured, and the page says so instead of guessing.
export function MonthlyReport({ brandId, now = Date.now() }: { brandId: string; now?: number }) {
  // The report's months are India's (Spending's are the ledger's, which are UTC).
  const months = lastMonths(now + 330 * 60_000)
  const [month, setMonth] = useState(months[0]!)
  const loaded = useLoad(
    () => api(monthSummaryReply, 'GET', `/brands/${brandId}/month-summary?month=${month}`),
    `${brandId}:${month}`,
  )
  const data = loaded.state === 'ready' && loaded.data.month === month ? loaded.data : null
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Monthly report: {monthName(month)}</h1>
          <p>
            What went out, what you decided and what the website check found.{' '}
            <Link href={`/b/${brandId}/reports`}>All reports</Link>
          </p>
        </div>
        <label className="field">
          <span className="tiny muted">Month</span>
          <select
            id="report-month"
            className="input"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {data ? (
        <p className="mb-4">
          <a
            className="btn onb-touch"
            href={`/api/v1/brands/${brandId}/month-summary/pdf?month=${month}`}
            download
          >
            Download PDF
          </a>
        </p>
      ) : null}
      {loaded.state === 'error' ? (
        <LoadError what="the monthly report" error={loaded.error} onRetry={loaded.retry} />
      ) : data === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <Body brandId={brandId} data={data} />
      )}
    </main>
  )
}

function Body({ brandId, data }: { brandId: string; data: Summary }) {
  const { posts, decisions, website } = data
  return (
    <>
      <p className="callout mb-4">
        <b>The month in short.</b> {inShort(data)}
      </p>
      <div className="kpi-row">
        {website && website.score !== null ? (
          <Card
            label="Website score"
            value={`${website.score} out of 100`}
            note={
              website.scoreChange === null
                ? undefined
                : `${website.scoreChange > 0 ? 'Up' : website.scoreChange < 0 ? 'Down' : 'Changed by'} ${Math.abs(website.scoreChange)} since the check before this month`
            }
          />
        ) : null}
        {website && website.asked > 0 ? (
          <Card label="AI answers that name you" value={`${website.named} of ${website.asked}`} />
        ) : null}
        <Card
          label="Posts published"
          value={`${posts.posted} of ${posts.planned}`}
          note={posts.waiting > 0 ? `${posts.waiting} waiting for you` : undefined}
        />
      </div>

      <section className="sec" aria-labelledby="h-decided">
        <div className="sec-head">
          <h2 id="h-decided">How approvals went</h2>
        </div>
        <dl className="kv">
          <dt>Approved</dt>
          <dd>{decisions.approved}</dd>
          <dt>Sent back for changes</dt>
          <dd>{decisions.changesRequested}</dd>
          <dt>Turned down</dt>
          <dd>{decisions.rejected}</dd>
        </dl>
      </section>

      {website && website.competitors.length > 0 ? (
        <section className="sec" aria-labelledby="h-rivals">
          <div className="sec-head">
            <h2 id="h-rivals">Competitors the AI assistant named</h2>
          </div>
          <ul className="list panel">
            {website.competitors.map((c) => (
              <li key={c.name}>
                <span>
                  {c.name}, named in the answers to {c.questions} of {website.questions} questions
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {website ? (
        <section className="sec" aria-labelledby="h-site">
          <div className="sec-head">
            <h2 id="h-site">What to fix on your website</h2>
          </div>
          {website.toFix.length === 0 ? (
            <p>The check found nothing to fix.</p>
          ) : (
            <ul className="list panel">
              {website.toFix.map((title) => (
                <li key={title}>
                  <span>{title}</span>
                </li>
              ))}
            </ul>
          )}
          <p>
            {website.openCount > 0
              ? `${website.openCount} ${website.openCount === 1 ? 'thing' : 'things'} to fix in all. `
              : ''}
            <Link href={`/b/${brandId}/reports/${website.reportId}`}>Open the full check</Link>
          </p>
        </section>
      ) : null}

      <section className="sec" aria-labelledby="h-next">
        <div className="sec-head">
          <h2 id="h-next">Next</h2>
        </div>
        {data.renewsOn ? <p>Your services are paid until {longDay(data.renewsOn)}.</p> : null}
        <p className="small sub">
          Visits from your posts are not measured yet, so none are shown. Costs are on{' '}
          <Link href={`/b/${brandId}/spending`}>Spending</Link>.
        </p>
      </section>
    </>
  )
}
