'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Fragment, useEffect, useState } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { reportReply, reportStartedReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { formatMicros, formatTime } from './format'
import { failureWords } from './onboarding-words'
import { SpeedBlock } from './SpeedBlock'
import {
  GEMINI_OWNER_ONLY,
  GEMINI_STAND_IN_NOTE,
  KEEP_ONE_QUESTION,
  LEAVE_NOTE,
  MAX_QUESTIONS,
  METHOD_NOTE,
  NAMED_CHANGE_WORDS,
  REPEAT_NOTE,
  NEW_QUESTIONS_NOTE,
  POLL_MS,
  SAME_QUESTIONS_NOTE,
  SEVERITY_ICON,
  SEVERITY_WORD,
  answerTotals,
  CHECKED_MONTHLY,
  countCell,
  changeWords,
  enginesSentence,
  engineStatusSentence,
  failureLine,
  isOpen,
  namedWords,
  scoreSentence,
  sinceTitle,
  stageLines,
  visibilitySentence,
} from './report-words'

type Report = z.infer<typeof reportReply>
type Finding = Report['findings'][number]
const ORDER = { high: 0, medium: 1, low: 2 } as const

type Note = NonNullable<Report['summary']>['findings'][number]

function ChangeList({ title, items }: { title: string; items: { id: string; title: string }[] }) {
  return (
    <div>
      <b>{title}</b>
      {items.length === 0 ? (
        <p className="muted">None.</p>
      ) : (
        <ul className="bullets">
          {items.map((f) => (
            <li key={f.id}>{f.title}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function FindingRow({ finding, note }: { finding: Finding; note: Note | undefined }) {
  return (
    <li className="rep-finding">
      <details>
        <summary>
          <span className={`tag sev-${finding.severity}`}>
            <span aria-hidden="true">{SEVERITY_ICON[finding.severity]} </span>
            {SEVERITY_WORD[finding.severity]}
          </span>{' '}
          {finding.title}
        </summary>
        <div className="stack rep-detail">
          <p>
            <b>Why it matters.</b> {note?.meaning ?? 'This affects how easily your site is found.'}
          </p>
          <p>
            <b>What to do.</b> {note?.action ?? 'Fix this, then run the check again.'}
          </p>
          {finding.evidence.urls.length > 0 ? (
            <div>
              <b>Where we saw it.</b>
              <ul className="bullets">
                {finding.evidence.urls.slice(0, 10).map((url) => (
                  <li key={url} className="onb-wrap small">
                    {url}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </details>
    </li>
  )
}

// One engine's answers, question by question: how many named and cited the business, and who was named instead.
function ProbeTable({ probes }: { probes: Report['probes'] }) {
  const [shown, setShown] = useState<Set<number>>(new Set())
  return (
    <div className="scroll-x">
      {probes.some((p) => (p.timesAsked ?? 1) > 1) ? <p className="muted">{REPEAT_NOTE}</p> : null}
      <table className="rep-table">
        <thead>
          <tr>
            <th scope="col">Question</th>
            <th scope="col">You named</th>
            <th scope="col">You cited</th>
            <th scope="col">Named instead</th>
          </tr>
        </thead>
        <tbody>
          {probes.map((p, i) => (
            <Fragment key={p.question}>
              <tr>
                <td>
                  <button
                    className="rep-q"
                    type="button"
                    aria-expanded={shown.has(i)}
                    onClick={() =>
                      setShown((now) => {
                        const next = new Set(now)
                        if (next.has(i)) next.delete(i)
                        else next.add(i)
                        return next
                      })
                    }
                  >
                    {p.question}
                  </button>
                </td>
                <td>{p.notMeasured ? 'Not measured' : countCell(p.timesNamed, p.timesAsked, p.named)}</td>
                <td>{p.notMeasured ? 'Not measured' : countCell(p.timesCited, p.timesAsked, p.cited)}</td>
                <td>{[...p.competitorsNamed, ...p.otherDomains].slice(0, 5).join(', ') || '—'}</td>
              </tr>
              {shown.has(i) ? (
                <tr>
                  <td colSpan={4} className="rep-answer">
                    {p.notMeasured ? (
                      <p>This question could not be asked, so it is not measured.</p>
                    ) : (
                      <>
                        <p>{p.answer}</p>
                        {p.namedSentence ? (
                          <p>
                            <b>The sentence that names you.</b> {p.namedSentence}
                          </p>
                        ) : null}
                        {p.sources.length > 0 ? (
                          <ul className="bullets">
                            {p.sources.map((s) => (
                              <li key={s} className="onb-wrap small">
                                {s}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </>
                    )}
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// Gemini's answers beside Claude's. The core sends them to the platform owner only, and this is drawn only for the
// platform owner too, so a customer never sees Gemini or this note.
function GeminiPanel({
  engine,
  claude,
  change,
}: {
  engine: NonNullable<Report['engines']>[number]
  claude: { named: number; asked: number }
  change: NonNullable<NonNullable<Report['comparison']>['engines']>[number] | undefined
}) {
  const totals = answerTotals(engine.probes)
  const status = engineStatusSentence(engine)
  const both = enginesSentence(claude, totals)
  return (
    <section className="panel pad stack" aria-labelledby="gemini-title">
      <h2 id="gemini-title">Gemini, for you only</h2>
      <p className="muted">{GEMINI_OWNER_ONLY}</p>
      {status ? (
        <div className="callout warn" role="status">
          <b>{status}</b>
          {engine.note ? <p className="small">{engine.note}</p> : null}
        </div>
      ) : null}
      {both ? <p>{both}</p> : null}
      {change && change.askedAfter > 0 ? (
        <>
          <p>
            Gemini:{' '}
            {namedWords(change.aiNamedAfter, change.aiNamedBefore, change.askedAfter, change.askedBefore)}
          </p>
          {change.askedBefore > 0 ? <p>{NAMED_CHANGE_WORDS[change.aiNamedChange]}</p> : null}
        </>
      ) : null}
      {engine.probes.length > 0 ? <ProbeTable probes={engine.probes} /> : null}
      <p className="muted small">
        {GEMINI_STAND_IN_NOTE} Model: {engine.model}.
      </p>
    </section>
  )
}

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
  const toReport = (id: string) => router.push(`/b/${brandId}/search/${id}`)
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
  const cleaned = questions.map((q) => q.trim()).filter((q) => q !== '')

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
          <Link className="btn" href={`/b/${brandId}/search`}>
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
  // Only for the platform owner (the core sends it to no one else).
  const gemini = owner ? report.engines?.find((e) => e.engine === 'gemini') : undefined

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

      <section className="panel pad stack">
        <div className="rep-score">
          <span className="rep-score-n">{report.score === null ? '—' : report.score}</span>
          <span className="muted"> {report.score === null ? '' : 'out of 100'}</span>
        </div>
        <p>{scoreSentence(report.score)}</p>
        {change && !report.comparison ? <p className="muted">{change}.</p> : null}
        <p>{visibilitySentence(totals.named, totals.asked)}</p>
        {report.summary ? <p>{report.summary.summary}</p> : null}
      </section>

      {report.comparison ? (
        <section className="panel pad stack" aria-labelledby="since-title">
          <h2 id="since-title">{sinceTitle(report.comparison.previousAt, report.createdAt)}</h2>
          <p>
            {report.comparison.scoreChange === null
              ? 'The score cannot be compared.'
              : report.comparison.scoreChange === 0
                ? 'The score has not changed.'
                : `The score is ${report.comparison.scoreChange > 0 ? 'up' : 'down'} ${Math.abs(report.comparison.scoreChange)} points.`}
          </p>
          <ChangeList title="Fixed" items={report.comparison.fixed} />
          <ChangeList title="New problems" items={report.comparison.newlyBroken} />
          <p>
            {namedWords(
              report.comparison.aiNamedAfter,
              report.comparison.aiNamedBefore,
              report.comparison.askedAfter,
              report.comparison.askedBefore,
            )}
          </p>
          {report.comparison.askedAfter > 0 && report.comparison.askedBefore > 0 ? (
            <>
              <p>{NAMED_CHANGE_WORDS[report.comparison.aiNamedChange]}</p>
              <p className="muted">
                {report.comparison.sameQuestions ? SAME_QUESTIONS_NOTE : NEW_QUESTIONS_NOTE}
              </p>
            </>
          ) : null}
          {report.comparison.newCompetitors.length > 0 ? (
            <p>Named in the answers for the first time: {report.comparison.newCompetitors.join(', ')}.</p>
          ) : null}
        </section>
      ) : null}

      <section className="panel pad stack">
        <h2>Fix first</h2>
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
          <ProbeTable probes={report.probes} />
        )}
      </section>

      {gemini ? (
        <GeminiPanel
          engine={gemini}
          claude={totals}
          change={report.comparison?.engines?.find((e) => e.engine === 'gemini')}
        />
      ) : null}

      {report.questions.length > 0 ? (
        <section className="panel pad stack">
          <h2>Questions asked</h2>
          {owner ? (
            <>
              <ul className="stack">
                {questions.map((q, i) => (
                  <li key={i} className="row">
                    <input
                      id={`q-${i}`}
                      className="input grow"
                      aria-label={`Question ${i + 1}`}
                      value={q}
                      maxLength={200}
                      onChange={(event) =>
                        setQuestions((now) => now.map((v, at) => (at === i ? event.target.value : v)))
                      }
                    />
                    <button
                      className="btn sm"
                      type="button"
                      aria-label={`Remove question ${i + 1}`}
                      onClick={() => setQuestions((now) => now.filter((_v, at) => at !== i))}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
              <div className="row">
                <button
                  className="btn"
                  type="button"
                  disabled={questions.length >= MAX_QUESTIONS}
                  onClick={() => setQuestions((now) => [...now, ''])}
                >
                  Add a question
                </button>
                <button
                  className="btn primary"
                  type="button"
                  disabled={busy || cleaned.length === 0}
                  onClick={() =>
                    void run(`/brands/${brandId}/reports/${report.id}/rerun`, { questions: cleaned })
                  }
                >
                  Run again with these
                </button>
              </div>
              {cleaned.length === 0 ? <p className="warntext">{KEEP_ONE_QUESTION}</p> : null}
            </>
          ) : (
            <ul className="bullets">
              {report.questions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section className="panel pad stack">
        <h2>How this was measured</h2>
        <p className="muted">
          Measured on {formatTime(report.measurements?.measuredAt ?? report.createdAt)}. {METHOD_NOTE}
        </p>
        {report.costUsdMicros !== undefined ? (
          <p className="muted small">
            Cost for us, not in the PDF: {formatMicros(report.costUsdMicros, 'USD')}
          </p>
        ) : null}
      </section>
    </main>
  )
}
