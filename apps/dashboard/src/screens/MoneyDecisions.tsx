'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import {
  capSuggestion,
  capSuggestionsReply,
  estimateRow,
  estimatesReply,
  type CapSuggestion,
  type EstimateRow,
} from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { MONEY_EMPTY, MONEY_SUB, MONEY_TITLE } from './approvals-words'
import { PHOTO_BEING_MADE } from './ideas-words'
import {
  APPROVE_CHANGE,
  MADE_LINE,
  NOT_ALLOWED,
  NOT_MADE_LINE,
  NOT_MADE_TITLE,
  NOT_NOW,
  OPEN_POST,
  SCRIPT_LINK,
  TRY_AGAIN,
  approvePrice,
  creditLine,
  decideProblem,
  decidedLine,
  moveSub,
  moveTitle,
  notMadeLine,
} from './money-words'

// "Decisions about money" on Approvals: each price put to the customer for making something, and each suggestion to
// move ad cap. Each needs its own yes; a yes on a price charges nothing until it is made. A picture post is made at
// once on a yes; one whose making failed stays here with the reason and a Try again. A photo made with AI is made by
// the worker a little later, so the screen looks again until it is there.
const POLL_MS = 4000
const isComing = (e: EstimateRow): boolean =>
  e.method === 'photo' && e.state === 'approved' && e.makeError === null
const estimateSaid = (done: EstimateRow): string =>
  isComing(done)
    ? PHOTO_BEING_MADE
    : done.state === 'made'
      ? MADE_LINE
      : done.state === 'approved' && done.makeError !== null
        ? NOT_MADE_LINE
        : decidedLine(done.state === 'approved' ? 'approved' : 'declined', 'price')
// `onChanged` runs after every decision and every Try again, so the page around it can read what was made.
export function MoneyDecisions({
  brandId,
  mayDecide,
  onChanged,
}: {
  brandId: string
  mayDecide: boolean
  onChanged?: () => Promise<void>
}) {
  const loaded = useLoad(async () => {
    if (!mayDecide) return null
    const [estimates, moves] = await Promise.all([
      api(estimatesReply, 'GET', `/brands/${brandId}/estimates`),
      api(capSuggestionsReply, 'GET', `/brands/${brandId}/cap-suggestions`),
    ])
    return { estimates, moves: moves.items }
  }, `money-${brandId}-${mayDecide}`)
  const [busy, setBusy] = useState<string | null>(null)
  const [said, setSaid] = useState<Record<string, string>>({})
  const [problems, setProblems] = useState<Record<string, string>>({})
  // The post a yes just made, by estimate, for its link.
  const [madePost, setMadePost] = useState<Record<string, string>>({})

  const items = loaded.state === 'ready' && loaded.data ? loaded.data.estimates.items : null
  const coming = items?.some(isComing) ?? false
  // The photos waited for, so their arrival (or failure) is noticed.
  const watched = useRef<string[]>([])
  const changed = useRef(onChanged)
  changed.current = onChanged
  const { refresh } = loaded
  useEffect(() => {
    if (!coming) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [coming, refresh])
  useEffect(() => {
    if (!items) return
    const settled = items.filter((e) => watched.current.includes(e.id) && !isComing(e))
    watched.current = items.filter(isComing).map((e) => e.id)
    for (const e of settled) {
      // A failed one moves to the "not made" list, which gives the reason.
      setSaid((s) => {
        const next = { ...s }
        if (e.state === 'made') next[e.id] = MADE_LINE
        else delete next[e.id]
        return next
      })
      if (e.contentItemId !== null) setMadePost((m) => ({ ...m, [e.id]: e.contentItemId! }))
    }
    if (settled.some((e) => e.state === 'made')) void changed.current?.()
  }, [items])

  const decide = async (kind: 'estimate' | 'cap', id: string, decision: 'approve' | 'decline') => {
    setBusy(id)
    setProblems((p) => ({ ...p, [id]: '' }))
    try {
      const path = kind === 'estimate' ? `estimates/${id}` : `cap-suggestions/${id}`
      const url = `/brands/${brandId}/${path}/${decision}`
      if (kind === 'estimate') {
        const done = await api(estimateRow, 'POST', url)
        if (isComing(done)) watched.current.push(id)
        setSaid((s) => ({ ...s, [id]: estimateSaid(done) }))
        if (done.contentItemId !== null) setMadePost((m) => ({ ...m, [id]: done.contentItemId! }))
      } else {
        const done = await api(capSuggestion, 'POST', url)
        setSaid((s) => ({
          ...s,
          [id]: decidedLine(done.state === 'approved' ? 'approved' : 'declined', 'move'),
        }))
      }
      await loaded.refresh()
      await onChanged?.()
    } catch (error) {
      setProblems((p) => ({ ...p, [id]: decideProblem(error) }))
    } finally {
      setBusy(null)
    }
  }

  // Making it again: the same estimate, charged once whatever happens.
  const retry = async (id: string) => {
    setBusy(id)
    setProblems((p) => ({ ...p, [id]: '' }))
    try {
      const done = await api(estimateRow, 'POST', `/brands/${brandId}/estimates/${id}/make`)
      if (done.state === 'made') {
        setSaid((s) => ({ ...s, [id]: MADE_LINE }))
        if (done.contentItemId !== null) setMadePost((m) => ({ ...m, [id]: done.contentItemId! }))
      } else if (done.makeError !== null) setProblems((p) => ({ ...p, [id]: done.makeError! }))
      else if (isComing(done)) {
        watched.current.push(id)
        setSaid((s) => ({ ...s, [id]: PHOTO_BEING_MADE }))
      }
      await loaded.refresh()
      await onChanged?.()
    } catch (error) {
      setProblems((p) => ({ ...p, [id]: decideProblem(error) }))
    } finally {
      setBusy(null)
    }
  }

  const waitingEstimates =
    loaded.state === 'ready' && loaded.data
      ? loaded.data.estimates.items.filter((e) => e.state === 'waiting')
      : []
  const notMade =
    loaded.state === 'ready' && loaded.data
      ? loaded.data.estimates.items.filter((e) => e.state === 'approved' && e.makeError !== null)
      : []
  const waitingMoves =
    loaded.state === 'ready' && loaded.data ? loaded.data.moves.filter((m) => m.state === 'waiting') : []
  const justDecided = Object.keys(said)
  // Photos still being made that were said yes to earlier (before this screen was opened).
  const stillComing = (items ?? []).filter((e) => isComing(e) && !(e.id in said))
  return (
    <section className="stack" aria-labelledby="h-ap-money">
      <div>
        <h2 id="h-ap-money" className="subhead">
          {MONEY_TITLE}
        </h2>
        <p className="muted small">{MONEY_SUB}</p>
      </div>
      {!mayDecide ? <p className="sub">{NOT_ALLOWED}</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="the money decisions" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' && loaded.data ? (
        <>
          {waitingEstimates.length === 0 &&
          waitingMoves.length === 0 &&
          notMade.length === 0 &&
          stillComing.length === 0 &&
          justDecided.length === 0 ? (
            <p className="sub">{MONEY_EMPTY}</p>
          ) : null}
          {justDecided.map((id) => (
            <div key={id} className="callout" role="status">
              {said[id]}{' '}
              {madePost[id] ? <Link href={`/b/${brandId}/inbox/${madePost[id]}`}>{OPEN_POST}</Link> : null}
            </div>
          ))}
          <ul className="stack">
            {stillComing.map((e: EstimateRow) => (
              <li key={e.id} className="panel pad">
                <b>{e.title}</b>
                <div className="small sub">{PHOTO_BEING_MADE}</div>
              </li>
            ))}
            {notMade.map((e: EstimateRow) => (
              <li key={e.id} className="panel pad stack">
                <div>
                  <b>{e.title}</b>
                  <div className="small sub">{NOT_MADE_TITLE}</div>
                </div>
                <div className="callout warn" role="alert">
                  {problems[e.id] ? problems[e.id] : notMadeLine(e.makeError!)}
                </div>
                <div className="row-gap">
                  <button
                    className="btn primary"
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void retry(e.id)}
                  >
                    {busy === e.id ? 'Making…' : TRY_AGAIN}
                  </button>
                </div>
              </li>
            ))}
            {waitingEstimates.map((e: EstimateRow) => (
              <li key={e.id} className="panel pad stack">
                <div>
                  <b>{e.title}</b>
                  <div className="small sub">{e.detail}</div>
                  <div className="small sub">
                    {creditLine(loaded.data!.estimates.credit?.leftInrMicros ?? null)}
                  </div>
                </div>
                {problems[e.id] ? (
                  <div className="callout warn" role="alert">
                    {problems[e.id]}
                  </div>
                ) : null}
                <div className="row-gap">
                  {e.ideaId ? (
                    <Link className="btn" href={`/b/${brandId}/ideas`}>
                      {SCRIPT_LINK}
                    </Link>
                  ) : null}
                  <button
                    className="btn"
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void decide('estimate', e.id, 'decline')}
                  >
                    {NOT_NOW}
                  </button>
                  <button
                    className="btn primary"
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void decide('estimate', e.id, 'approve')}
                  >
                    {approvePrice(e.amountInrMicros)}
                  </button>
                </div>
              </li>
            ))}
            {waitingMoves.map((m: CapSuggestion) => (
              <li key={m.id} className="panel pad stack">
                <div>
                  <b>{moveTitle(m.fromPlatform, m.toPlatform, m.amountInr)}</b>
                  <div className="small sub">{m.reason}</div>
                  <div className="small sub">{moveSub}</div>
                </div>
                {problems[m.id] ? (
                  <div className="callout warn" role="alert">
                    {problems[m.id]}
                  </div>
                ) : null}
                <div className="row-gap">
                  <button
                    className="btn"
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void decide('cap', m.id, 'decline')}
                  >
                    {NOT_NOW}
                  </button>
                  <button
                    className="btn primary"
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void decide('cap', m.id, 'approve')}
                  >
                    {APPROVE_CHANGE}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  )
}
