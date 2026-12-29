'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { api } from '../api/client'
import { reportListReply, weekSummariesReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { useFrame } from '../frame/frame-context'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { AnswersForAiSearch } from './AnswersForAiSearch'
import { ReportForm } from './CheckWebsite'
import { words } from './format'
import {
  CHECKED_MONTHLY,
  HEALTH_TAG,
  NO_REPORTS,
  PARTIAL_EXPLAINED,
  SCORE_ARROW,
  changeWords,
  dayMonth,
  formatIst,
  healthWord,
} from './report-words'

// The address as a person reads it: no https, no www, no trailing slash.
const siteName = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')

interface Listed {
  id: string
  createdAt: string
  siteUrl: string
  score: number | null
  state: string
}

// The scores of the newest scored report's site, oldest first: a line needs two.
function ScoreOverTime({ reports }: { reports: Listed[] }) {
  const scored = reports.flatMap((r) =>
    r.state === 'ready' && r.score !== null ? [{ ...r, score: r.score, site: siteName(r.siteUrl) }] : [],
  )
  const site = scored[0]?.site
  const points = scored
    .filter((r) => r.site === site)
    .slice(0, 6)
    .reverse()
  if (points.length < 2) return null
  return (
    <section className="panel pad stack" aria-labelledby="h-trend">
      <h2 id="h-trend" className="head-18">
        Score over time: {site}
      </h2>
      <ul className="rep-trend">
        {points.map((r) => (
          <li key={r.id}>
            <span>{dayMonth(r.createdAt)}</span>
            <progress max={100} value={r.score} aria-hidden="true" />
            <b>{r.score} out of 100</b>
          </li>
        ))}
      </ul>
    </section>
  )
}

// This month's report, to open or to keep.
function MonthBlock({ brandId }: { brandId: string }) {
  // The month as India counts it.
  const month = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7)
  const words = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return (
    <section className="sec" aria-labelledby="h-month">
      <div className="sec-head">
        <h2 id="h-month">Monthly report</h2>
      </div>
      <div className="panel">
        <ul className="list">
          <li className="wrap-row">
            <div className="grow">
              <b>{words}</b>
              <div className="small sub">The month in plain figures: posts, approvals and your website.</div>
            </div>
            <Link className="btn sm primary" href={`/b/${brandId}/reports/month`}>
              Open
            </Link>
            <a
              className="btn sm"
              href={`/api/v1/brands/${brandId}/month-summary/pdf?month=${month}`}
              aria-label={`Download PDF of the monthly report, ${words}`}
              download
            >
              PDF
            </a>
          </li>
        </ul>
      </div>
    </section>
  )
}

// The last weeks in figures. Nothing is shown when there is nothing to say, or it cannot be read.
function WeeklySummaries({ brandId }: { brandId: string }) {
  const loaded = useLoad(
    () => api(weekSummariesReply, 'GET', `/brands/${brandId}/week-summaries`),
    `weeks-${brandId}`,
  )
  if (loaded.state !== 'ready' || loaded.data.weeks.length === 0) return null
  return (
    <section className="sec" aria-labelledby="h-weeks">
      <div className="sec-head">
        <h2 id="h-weeks">Weekly summaries</h2>
      </div>
      <div className="panel">
        <ul className="list" aria-label="Weekly summaries">
          {loaded.data.weeks.map((w) => (
            <li key={w.weekStart}>
              <div>
                <b>Week of {dayMonth(`${w.weekStart}T00:00:00Z`)}</b>
                <div className="small sub">
                  {[
                    w.planned > 0 ? `${w.posted} of ${w.planned} planned posts published` : null,
                    w.approved > 0 ? `${w.approved} ${w.approved === 1 ? 'approval' : 'approvals'}` : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

// A brand's website reports, newest first. The platform owner runs a new one; everyone who can read the brand
// reads the list.
export function SearchReportsScreen({ brandId }: { brandId: string }) {
  const router = useRouter()
  const { session } = useShell()
  // A customer of a self-serve business reads reports; only the platform owner runs them.
  const customer = useFrame().brand?.selfServe === true && !session.platformOwner
  const loaded = useLoad(() => api(reportListReply, 'GET', `/brands/${brandId}/reports`), brandId)
  const [form, setForm] = useState(false)

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>{customer ? 'Reports' : 'Search'}</h1>
          <p>
            {customer
              ? 'Everything your agents measured, as a page you can read here or a PDF you can send.'
              : 'How findable the site is: its pages, and what an AI assistant says when buyers ask about it.'}
          </p>
        </div>
        {session.platformOwner ? (
          <button className="btn primary" type="button" onClick={() => setForm((v) => !v)}>
            Run a report
          </button>
        ) : null}
      </div>
      {form ? (
        <ReportForm
          brandId={brandId}
          onStarted={(_b, reportId) => router.push(`/b/${brandId}/reports/${reportId}`)}
        />
      ) : null}
      <MonthBlock brandId={brandId} />
      {loaded.state === 'error' ? (
        <LoadError what="the reports" error={loaded.error} onRetry={loaded.retry} />
      ) : loaded.state === 'loading' ? (
        <p className="muted">Loading…</p>
      ) : loaded.data.reports.length === 0 ? (
        <Empty title="No report yet">
          {customer ? 'Your website report appears here once your first check has run.' : NO_REPORTS}
        </Empty>
      ) : (
        <>
          <ScoreOverTime reports={loaded.data.reports} />
          <div className="panel">
            {customer ? <p className="muted pad">{CHECKED_MONTHLY}</p> : null}
            <ul className="list" aria-label="Website reports">
              {loaded.data.reports.map((r) => {
                const change = changeWords(r.scoreChange)
                const scored = r.state === 'ready' && r.score !== null ? r.score : null
                return (
                  <li key={r.id} className="wrap-row rep-row">
                    <div className="grow">
                      <b>
                        <Link href={`/b/${brandId}/reports/${r.id}`}>{formatIst(r.createdAt)}</Link>
                      </b>
                      <div className="small onb-wrap">{siteName(r.siteUrl)}</div>
                      <div className="muted small rep-row-score">
                        {scored === null ? (
                          'No score'
                        ) : (
                          <>
                            Score {scored} out of 100{' '}
                            <span className={`tag plain rep-word ${HEALTH_TAG[healthWord(scored)]}`}>
                              {healthWord(scored)}
                            </span>
                          </>
                        )}
                        {change && r.scoreChange !== null ? (
                          <span className={`rep-move ${r.scoreChange > 0 ? 'up' : 'down'}`}>
                            {' · '}
                            <span aria-hidden="true">
                              {r.scoreChange > 0 ? SCORE_ARROW.up : SCORE_ARROW.down}{' '}
                            </span>
                            {change}
                          </span>
                        ) : null}
                      </div>
                      {r.partial ? <div className="muted small">{PARTIAL_EXPLAINED}</div> : null}
                    </div>
                    {r.partial ? (
                      <span className="tag warn" title={PARTIAL_EXPLAINED}>
                        Partial
                      </span>
                    ) : null}
                    <span
                      className={`tag ${r.state === 'ready' ? 'ok' : r.state === 'failed' ? 'danger' : 'info'}`}
                    >
                      {words(r.state)}
                    </span>
                    {r.state === 'ready' ? (
                      <a
                        className="btn sm"
                        href={`/api/v1/brands/${brandId}/reports/${r.id}/pdf`}
                        aria-label={`Download PDF of the report of ${formatIst(r.createdAt)}`}
                        download
                      >
                        PDF
                      </a>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </div>
        </>
      )}
      {loaded.state === 'ready' ? <AnswersForAiSearch brandId={brandId} /> : null}
      {loaded.state === 'ready' ? <WeeklySummaries brandId={brandId} /> : null}
    </main>
  )
}
