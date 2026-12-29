'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { reportReply, reportStartedReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { formatTime } from './format'
import { failureWords } from './onboarding-words'
import { SpeedBlock } from './SpeedBlock'

import { OwnerPanel } from './report-owner'
import { FindingRow, HeadlineCards, ProbeTable, Rivals, SinceLastCheck } from './report-parts'
import {
  LEAVE_NOTE,
  METHOD_NOTE,
  POLL_MS,
  answerTotals,
  CHECKED_MONTHLY,
  changeWords,
  failureLine,
  isOpen,
  stageLines,
  summaryWithoutRepeats,
} from './report-words'

type Report = z.infer<typeof reportReply>
const ORDER = { high: 0, medium: 1, low: 2 } as const

function Progress({ report }: { report: Report }) {
  return (
    <section className="panel pad stack" aria-live="polite">
      <h2>Checking {report.measurements?.host ?? new URL(report.siteUrl).hostname}</h2>
      <ul className="rep-stages">
        {stageLines(report).map((line) => (
          <li key={line.id} className={`rep-stage ${line.state}`}>
            <span aria-hidden="true">
              {line.state === 'done' ? '✓' : line.state === 'active' ? '…' : '○'}
            </span>{' '}
            {line.label}
            {line.detail ? <b className="rep-count"> {line.detail}</b> : null}
          </li>
        ))}
      </ul>
      <p className="muted">{LEAVE_NOTE}</p>
    </section>
  )
}

export function SearchReportScreen({ brandId, reportId }: { brandId: string; reportId: string }) {
  const router = useRouter()
  const { session } = useShell()
  const loaded = useLoad(() => api(reportReply, 'GET', `/brands/${brandId}/reports/${reportId}`), reportId)
  const open = loaded.state === 'ready' && isOpen(loaded.data.state)
  const { refresh } = loaded
  // While the report runs the screen asks again every few seconds; leaving the page clears the timer.
  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [open, refresh])

  const [questions, setQuestions] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)
  const ready = loaded.state === 'ready' ? loaded.data : null
  useEffect(() => {
    if (ready?.state === 'ready') setQuestions(ready.questions)
  }, [ready?.id, ready?.state, ready?.questions])

  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="this report" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  if (loaded.state === 'loading') return <p className="page muted">Loading…</p>
  const report = loaded.data
  const owner = session.platformOwner
  const toReport = (id: string) => router.push(`/b/${brandId}/reports/${id}`)
  const inputOf = () => ({
    siteUrl: report.siteUrl,
    businessName: report.businessName,
    otherNames: report.otherNames,
    competitors: report.competitors,
    ...(report.place ? { place: report.place } : {}),
  })
  const run = async (path: string, body: unknown) => {
    setBusy(true)
    setError(null)
    try {
      toReport((await api(reportStartedReply, 'POST', path, body)).reportId)
    } catch (e) {
      setError(failureWords(e, 'The report could not be started. Try again.'))
    } finally {
      setBusy(false)
    }
  }
  const host = report.measurements?.host ?? new URL(report.siteUrl).hostname

  if (isOpen(report.state)) {
    return (
      <main id="content" className="page narrow">
        <Progress report={report} />
      </main>
    )
  }

  if (report.state === 'failed') {
    return (
      <main id="content" className="page narrow">
        <div className="page-head">
          <div>
            <h1>{host}</h1>
          </div>
        </div>
        <div className="callout warn" role="alert">
          <b>{report.failure ? failureLine(report.failure) : 'The report could not be finished.'}</b>
        </div>
        {error ? <p className="errtext">{error}</p> : null}
        <div className="row">
          {owner ? (
            <button
              className="btn primary onb-touch"
              type="button"
              disabled={busy}
              onClick={() => void run(`/brands/${brandId}/reports`, inputOf())}
            >
              Try again
            </button>
          ) : null}
          <Link className="btn" href={`/b/${brandId}/reports`}>
            All reports
          </Link>
        </div>
      </main>
    )
  }

  const notes = new Map((report.summary?.findings ?? []).map((f) => [f.id, f]))
  const ordered = [...report.findings].sort((a, b) => ORDER[a.severity] - ORDER[b.severity])
  const totals = answerTotals(report.probes)
  const change = changeWords(report.scoreChange)
  const summary = report.summary ? summaryWithoutRepeats(report.summary.summary, report.score, totals) : ''

  const unasked = report.questions.filter((q) => !report.probes.some((p) => p.question === q))

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>{host}</h1>
          <p>
            Checked {formatTime(report.finishedAt ?? report.createdAt)} ·{' '}
            {report.measurements?.pagesRead ?? 0} pages read · AI answers from Claude with web search
          </p>
          {report.source === 'monthly' ? <p className="muted">{CHECKED_MONTHLY}</p> : null}
        </div>
      </div>
      <div className="rep-actions">
        <a
          className="btn primary onb-touch"
          href={`/api/v1/brands/${brandId}/reports/${report.id}/pdf`}
          download
        >
          Download PDF
        </a>
        {owner ? (
          <button
            className="btn onb-touch"
            type="button"
            disabled={busy}
            onClick={() => void run(`/brands/${brandId}/reports`, inputOf())}
          >
            Run again
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="errtext" role="alert">
          {error}
        </p>
      ) : null}

      <div className="stack-l rep-column">
        <HeadlineCards score={report.score} totals={totals} change={report.comparison ? null : change} />

        {report.partial ? (
          <div className="callout warn" role="status">
            <b>This report is partial.</b>
            <ul className="bullets">
              {report.partialReasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {summary !== '' ? (
          <section className="panel pad stack">
            <p>{summary}</p>
          </section>
        ) : null}

        {report.comparison ? <SinceLastCheck comparison={report.comparison} now={report.createdAt} /> : null}

        <section className="panel pad stack">
          <h2>Fix first</h2>
          {ordered.length > 0 ? <p className="small sub">The next check shows what you fixed.</p> : null}
          {ordered.length === 0 ? (
            <p>Nothing to fix in what we measured.</p>
          ) : (
            <ul className="rep-findings">
              {ordered.slice(0, 3).map((f) => (
                <FindingRow key={f.id} finding={f} note={notes.get(f.id)} />
              ))}
            </ul>
          )}
          {ordered.length > 3 ? (
            <>
              <button
                className="btn onb-touch"
                type="button"
                aria-expanded={all}
                onClick={() => setAll((v) => !v)}
              >
                {all ? 'Hide the other findings' : `Show all ${ordered.length} findings`}
              </button>
              {all ? (
                <ul className="rep-findings">
                  {ordered.slice(3).map((f) => (
                    <FindingRow key={f.id} finding={f} note={notes.get(f.id)} />
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
        </section>

        <SpeedBlock measurements={report.measurements} />

        <section className="panel pad stack">
          <h2>AI visibility</h2>
          {report.probes.length === 0 ? (
            <p>No questions were asked of an AI assistant for this report.</p>
          ) : (
            <>
              <Rivals probes={report.probes} />
              <ProbeTable probes={report.probes} />
            </>
          )}
        </section>

        {/* The table above lists what was asked: only the questions left out are listed again. */}
        {unasked.length > 0 ? (
          <section className="panel pad stack">
            <h2>Questions not asked</h2>
            <ul className="bullets">
              {unasked.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="panel pad stack">
          <h2>How this was measured</h2>
          <p className="muted">
            Measured on {formatTime(report.measurements?.measuredAt ?? report.createdAt)}. {METHOD_NOTE}
          </p>
        </section>

        {/* Drawn for the platform owner only; the core sends Gemini and the cost to no one else either. */}
        {owner ? (
          <OwnerPanel
            report={report}
            claude={totals}
            questions={questions}
            setQuestions={setQuestions}
            busy={busy}
            onRun={(cleaned) =>
              void run(`/brands/${brandId}/reports/${report.id}/rerun`, { questions: cleaned })
            }
          />
        ) : null}
      </div>
    </main>
  )
}
