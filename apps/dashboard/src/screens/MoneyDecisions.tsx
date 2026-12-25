'use client'
import Link from 'next/link'
import { useState } from 'react'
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
import {
  APPROVE_CHANGE,
  NOT_ALLOWED,
  NOT_NOW,
  SCRIPT_LINK,
  approvePrice,
  creditLine,
  decideProblem,
  decidedLine,
  moveSub,
  moveTitle,
} from './money-words'

// "Decisions about money" on Approvals: each price put to the customer for making something, and each suggestion to
// move ad cap. Each needs its own yes; a yes on a price charges nothing until it is made.
export function MoneyDecisions({ brandId, mayDecide }: { brandId: string; mayDecide: boolean }) {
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

  const decide = async (kind: 'estimate' | 'cap', id: string, decision: 'approve' | 'decline') => {
    setBusy(id)
    setProblems((p) => ({ ...p, [id]: '' }))
    try {
      const path = kind === 'estimate' ? `estimates/${id}` : `cap-suggestions/${id}`
      const url = `/brands/${brandId}/${path}/${decision}`
      const done =
        kind === 'estimate' ? await api(estimateRow, 'POST', url) : await api(capSuggestion, 'POST', url)
      setSaid((s) => ({
        ...s,
        [id]: decidedLine(
          done.state === 'approved' ? 'approved' : 'declined',
          kind === 'estimate' ? 'price' : 'move',
        ),
      }))
      await loaded.refresh()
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
  const waitingMoves =
    loaded.state === 'ready' && loaded.data ? loaded.data.moves.filter((m) => m.state === 'waiting') : []
  const justDecided = Object.keys(said)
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
          {waitingEstimates.length === 0 && waitingMoves.length === 0 && justDecided.length === 0 ? (
            <p className="sub">{MONEY_EMPTY}</p>
          ) : null}
          {justDecided.map((id) => (
            <div key={id} className="callout" role="status">
              {said[id]}
            </div>
          ))}
          <ul className="stack">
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
