'use client'
import { useState } from 'react'
import type { z } from 'zod'
import type { reportReply } from '../api/schemas'
import { formatMicros } from './format'
import { ProbeTable } from './report-parts'
import {
  GEMINI_OWNER_ONLY,
  GEMINI_STAND_IN_NOTE,
  KEEP_ONE_QUESTION,
  MAX_QUESTIONS,
  NAMED_CHANGE_WORDS,
  OWNER_PANEL_NOTE,
  answerTotals,
  enginesSentence,
  engineStatusSentence,
  namedWords,
  removedNotice,
} from './report-words'

// The platform owner's part of the website report, in one closed panel. The screen draws it for the platform owner
// only, and the core sends Gemini and the cost to no one else, so a customer never sees any of it.

type Report = z.infer<typeof reportReply>

function LockIcon() {
  return (
    <svg
      className="rep-lock"
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

function CrossIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

// Gemini's answers beside Claude's, never added together.
function GeminiPart({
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
    <section className="stack" aria-labelledby="gemini-title">
      <h3 id="gemini-title">Gemini, for you only</h3>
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

// The question list for a run again: each question can be edited or removed, and the last removal undone.
function QuestionEditor(props: {
  questions: string[]
  setQuestions: (update: (now: string[]) => string[]) => void
  busy: boolean
  onRun: (questions: string[]) => void
}) {
  const { questions, setQuestions } = props
  const [removed, setRemoved] = useState<{ question: string; at: number } | null>(null)
  const cleaned = questions.map((q) => q.trim()).filter((q) => q !== '')
  const remove = (at: number) => {
    setRemoved({ question: questions[at] ?? '', at })
    setQuestions((now) => now.filter((_v, i) => i !== at))
  }
  const undo = () => {
    if (!removed) return
    setQuestions((now) => [...now.slice(0, removed.at), removed.question, ...now.slice(removed.at)])
    setRemoved(null)
  }
  return (
    <section className="stack" aria-labelledby="edit-questions-title">
      <h3 id="edit-questions-title">Change the questions and run again</h3>
      <ul className="stack">
        {questions.map((q, i) => (
          <li key={i} className="row">
            <input
              id={`q-${i}`}
              className="input grow"
              aria-label={`Question ${i + 1}`}
              value={q}
              maxLength={200}
              onChange={(event) => {
                const value = event.target.value
                setQuestions((now) => now.map((v, at) => (at === i ? value : v)))
              }}
            />
            <button
              className="btn sm rep-icon-btn"
              type="button"
              aria-label={`Remove: ${q.trim() === '' ? `question ${i + 1}` : q.trim()}`}
              title="Remove this question"
              onClick={() => remove(i)}
            >
              <CrossIcon />
            </button>
          </li>
        ))}
      </ul>
      {removed ? (
        <div className="row rep-undo" role="status">
          <span className="small">{removedNotice(removed.question)}</span>
          <button className="btn sm" type="button" onClick={undo}>
            Undo
          </button>
        </div>
      ) : null}
      <div className="row wrap">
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
          disabled={props.busy || cleaned.length === 0}
          onClick={() => props.onRun(cleaned)}
        >
          Run again with these
        </button>
      </div>
      {cleaned.length === 0 ? <p className="warntext">{KEEP_ONE_QUESTION}</p> : null}
    </section>
  )
}

export function OwnerPanel(props: {
  report: Report
  claude: { named: number; asked: number }
  questions: string[]
  setQuestions: (update: (now: string[]) => string[]) => void
  busy: boolean
  onRun: (questions: string[]) => void
}) {
  const { report } = props
  const gemini = report.engines?.find((e) => e.engine === 'gemini')
  const editable = report.questions.length > 0
  if (!gemini && report.costUsdMicros === undefined && !editable) return null
  return (
    <details className="panel pad rep-owner">
      <summary className="rep-owner-head">
        <LockIcon />
        <b>Owner only</b>
        <span className="small sub">{OWNER_PANEL_NOTE}</span>
        <span className="btn sm rep-owner-toggle">
          <span className="rep-when-closed">Show</span>
          <span className="rep-when-open">Hide</span>
        </span>
      </summary>
      <div className="stack rep-owner-body">
        {report.costUsdMicros !== undefined ? (
          <p className="muted small">
            Cost for us, not in the PDF: {formatMicros(report.costUsdMicros, 'USD')}
          </p>
        ) : null}
        {editable ? (
          <QuestionEditor
            questions={props.questions}
            setQuestions={props.setQuestions}
            busy={props.busy}
            onRun={props.onRun}
          />
        ) : null}
        {gemini ? (
          <GeminiPart
            engine={gemini}
            claude={props.claude}
            change={report.comparison?.engines?.find((e) => e.engine === 'gemini')}
          />
        ) : null}
      </div>
    </details>
  )
}
