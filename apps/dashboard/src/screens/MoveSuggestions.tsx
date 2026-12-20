'use client'
import { useState } from 'react'
import { api } from '../api/client'
import { capSuggestion, capSuggestionsReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { APPROVE_CHANGE, NOT_NOW, decideProblem, decidedLine, moveSub, moveTitle } from './money-words'

// The suggestion card on Campaigns ("Move ₹1,000 …"): approve the change or say not now. Nothing changes until a yes.
export function MoveSuggestions({ brandId, onChanged }: { brandId: string; onChanged: () => void }) {
  const loaded = useLoad(
    () => api(capSuggestionsReply, 'GET', `/brands/${brandId}/cap-suggestions`).catch(() => ({ items: [] })),
    `moves-${brandId}`,
  )
  const [busy, setBusy] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const decide = async (id: string, decision: 'approve' | 'decline') => {
    setBusy(id)
    setProblem(null)
    try {
      const done = await api(capSuggestion, 'POST', `/brands/${brandId}/cap-suggestions/${id}/${decision}`)
      setSaid(decidedLine(done.state === 'approved' ? 'approved' : 'declined', 'move'))
      await loaded.refresh()
      if (done.state === 'approved') onChanged()
    } catch (error) {
      setProblem(decideProblem(error))
    } finally {
      setBusy(null)
    }
  }
  const waiting = loaded.state === 'ready' ? loaded.data.items.filter((m) => m.state === 'waiting') : []
  if (waiting.length === 0 && !said) return null
  return (
    <section className="stack top-gap-l" aria-label="Suggestions">
      {said ? (
        <div className="callout" role="status">
          {said}
        </div>
      ) : null}
      {problem ? (
        <div className="callout warn" role="alert">
          {problem}
        </div>
      ) : null}
      {waiting.map((m) => (
        <div key={m.id} className="panel pad stack">
          <div>
            <b>{moveTitle(m.fromPlatform, m.toPlatform, m.amountInr)}</b>
            <div className="small sub">{m.reason}</div>
            <div className="small sub">{moveSub}</div>
          </div>
          <div className="row-gap">
            <button
              className="btn"
              type="button"
              disabled={busy !== null}
              onClick={() => void decide(m.id, 'decline')}
            >
              {NOT_NOW}
            </button>
            <button
              className="btn primary"
              type="button"
              disabled={busy !== null}
              onClick={() => void decide(m.id, 'approve')}
            >
              {APPROVE_CHANGE}
            </button>
          </div>
        </div>
      ))}
    </section>
  )
}
