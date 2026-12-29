'use client'
import { Fragment, useState } from 'react'
import type { z } from 'zod'
import type { reportReply } from '../api/schemas'
import {
  AI_NOISE_NOTE,
  HEALTH_TAG,
  NAMED_CHANGE_WORDS,
  NEW_QUESTIONS_NOTE,
  NONE_NAMED,
  NOTHING_CHANGED,
  REPEAT_NOTE,
  SAME_QUESTIONS_NOTE,
  SEVERITY_ICON,
  SEVERITY_WORD,
  citedSentence,
  countCell,
  healthWord,
  namedInstead,
  namedWords,
  scoreSentence,
  shortTitle,
  sinceTitle,
  visibilitySentence,
} from './report-words'

// The pieces of the website report that every reader sees. The owner-only pieces are in report-owner.tsx.

type Report = z.infer<typeof reportReply>
type Finding = Report['findings'][number]
type Note = NonNullable<Report['summary']>['findings'][number]
type Comparison = NonNullable<Report['comparison']>

// The two figures that answer "how am I doing": site health and how often Claude's answers name the business.
// Gemini is never counted here; its figures stay in the owner-only panel.
export function HeadlineCards(props: {
  score: number | null
  totals: { named: number; asked: number; cited: number }
  change: string | null
}) {
  const { score, totals, change } = props
  const word = score === null ? null : healthWord(score)
  return (
    <div className="grid2 rep-cards">
      <div className="panel pad rep-stat" data-stat="health">
        <div className="small sub">Site health</div>
        {score === null || word === null ? (
          <div className="score-big">Not scored</div>
        ) : (
          <div className="score-big">
            {score} <span className="small sub">out of 100</span>{' '}
            <span className={`tag plain rep-word ${HEALTH_TAG[word]}`}>{word}</span>
          </div>
        )}
        <p className="small sub">{scoreSentence(score)}</p>
        {change ? <p className="small sub">{change}.</p> : null}
      </div>
      <div className="panel pad rep-stat" data-stat="ai">
        <div className="small sub">AI answers that name you</div>
        {totals.asked === 0 ? (
          <>
            <div className="score-big">Not measured</div>
            <p className="small sub">{visibilitySentence(0, 0)}</p>
          </>
        ) : (
          <>
            <div className="score-big">
              {totals.named} <span className="small sub">of {totals.asked} AI answers</span>
            </div>
            <p className="small sub">{citedSentence(totals.cited, totals.asked)}</p>
            <p className="small muted">{AI_NOISE_NOTE}</p>
          </>
        )}
      </div>
    </div>
  )
}

export function FindingRow({ finding, note }: { finding: Finding; note: Note | undefined }) {
  const title = shortTitle(finding)
  return (
    <li className="rep-finding">
      <details>
        <summary className="rep-finding-head">
          <span className={`tag plain sev-${finding.severity}`}>
            <span aria-hidden="true">{SEVERITY_ICON[finding.severity]} </span>
            {SEVERITY_WORD[finding.severity]}
          </span>
          <span className="rep-finding-text">
            <b>{title}</b>
            <span className="small sub rep-meaning">
              {note?.meaning ?? 'This affects how easily your site is found.'}
            </span>
          </span>
        </summary>
        <div className="stack rep-detail">
          {/* The full finding, when the bold title above is a shortened form of it. */}
          {finding.title.replace(/[.!?]$/, '') !== title ? <p>{finding.title}</p> : null}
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

// Who an answer named instead: small chips, the owner's competitors first, or a calm "None named".
function NamedInstead({ probe }: { probe: Report['probes'][number] }) {
  const names = namedInstead(probe)
  if (names.length === 0) return <span className="tag ok">{NONE_NAMED}</span>
  return (
    <ul className="rep-chips">
      {names.map((n) => (
        <li key={n.name} className={`rep-chip${n.competitor ? ' comp' : ''}`}>
          {n.name}
          {n.competitor ? <span className="sr-only"> (a competitor)</span> : null}
        </li>
      ))}
    </ul>
  )
}

// One engine's answers, question by question: how many named and cited the business, and who was named instead.
// Each competitor the answers named, and in how many of the questions that were answered: most first.
export function Rivals({ probes }: { probes: Report['probes'] }) {
  const answered = probes.filter((p) => !p.notMeasured)
  const counts = new Map<string, number>()
  for (const probe of answered)
    for (const name of new Set(probe.competitorsNamed)) counts.set(name, (counts.get(name) ?? 0) + 1)
  if (counts.size === 0) return null
  return (
    <div>
      <h3 className="subhead">Competitors named in the answers</h3>
      <ul className="rep-rivals">
        {[...counts]
          .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
          .map(([name, n]) => (
            <li key={name}>
              <b>{name}</b>: named in the answers to {n} of {answered.length} questions
            </li>
          ))}
      </ul>
    </div>
  )
}

export function ProbeTable({ probes }: { probes: Report['probes'] }) {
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
                <td>{p.notMeasured ? 'Not measured' : <NamedInstead probe={p} />}</td>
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

function ChangeList({ title, items }: { title: string; items: { id: string; title: string }[] }) {
  return (
    <div>
      <b>
        {title} ({items.length})
      </b>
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

// What changed since the report before, worked out by the server. When no finding moved, one calm line.
export function SinceLastCheck({ comparison, now }: { comparison: Comparison; now: string }) {
  const still = comparison.fixed.length === 0 && comparison.newlyBroken.length === 0
  return (
    <section className="panel pad stack" aria-labelledby="since-title">
      <h2 id="since-title">{sinceTitle(comparison.previousAt, now)}</h2>
      <p>
        {comparison.scoreChange === null
          ? 'The score cannot be compared.'
          : comparison.scoreChange === 0
            ? 'The score has not changed.'
            : `The score is ${comparison.scoreChange > 0 ? 'up' : 'down'} ${Math.abs(comparison.scoreChange)} points.`}
      </p>
      {still ? (
        <p className="muted">{NOTHING_CHANGED}</p>
      ) : (
        <>
          <ChangeList title="Fixed" items={comparison.fixed} />
          <ChangeList title="New problems" items={comparison.newlyBroken} />
        </>
      )}
      <p>
        {namedWords(
          comparison.aiNamedAfter,
          comparison.aiNamedBefore,
          comparison.askedAfter,
          comparison.askedBefore,
        )}
      </p>
      {comparison.askedAfter > 0 && comparison.askedBefore > 0 ? (
        <>
          <p>{NAMED_CHANGE_WORDS[comparison.aiNamedChange]}</p>
          <p className="muted">{comparison.sameQuestions ? SAME_QUESTIONS_NOTE : NEW_QUESTIONS_NOTE}</p>
        </>
      ) : null}
      {comparison.newCompetitors.length > 0 ? (
        <p>Named in the answers for the first time: {comparison.newCompetitors.join(', ')}.</p>
      ) : null}
    </section>
  )
}
