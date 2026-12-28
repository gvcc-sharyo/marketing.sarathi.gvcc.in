'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { z } from 'zod'
import { ApiError, api, sendOnLeave, warmCsrfToken } from '../../api/client'
import {
  customerAnswerSaved,
  customerQuestionnaireFinished,
  customerQuestionnaireReply,
} from '../../api/schemas'
import { LoadError } from '../../frame/LoadError'
import { AccountsPart } from '../ConnectAccounts'
import { useLoad } from '../../api/use-load'
import { formatRupees } from '../customer-words'
import { OrderSteps } from './OrderParts'

type Reply = z.infer<typeof customerQuestionnaireReply>
type Part = Reply['parts'][number]
type Question = Part['questions'][number]
type Status = 'pending' | 'saved' | 'error'

// How long an answer waits after the last keystroke before it is saved.
export const SAVE_MS = 800
const MAX_ANSWER = 2000

function words(error: unknown, otherwise: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'payment_needed') return 'The questionnaire opens once your payment is confirmed.'
    if (error.code === 'needed_parts')
      return 'Answer the questions marked needed and choose your accounts first.'
    if (error.code === 'questionnaire_finished') return 'You have already finished the questionnaire.'
    if (error.status === 403) return 'Only the business admin can answer the questionnaire.'
  }
  return otherwise
}

// "Parts 1, 2 and 6" for the needed parts.
function neededNote(ids: number[]): string {
  if (ids.length === 0) return 'No part'
  if (ids.length === 1) return `Part ${ids[0]}`
  return `Parts ${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`
}

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })

// Tell us about your business (docs/mockups/customer-questionnaire.html): the fixed questions in parts, saved as you
// type, and "Start my agents" once the needed parts are answered.
export function CustomerQuestionnaire({ brandId }: { brandId: string }) {
  const router = useRouter()
  const base = `/brands/${brandId}/questionnaire`
  const loaded = useLoad(() => api(customerQuestionnaireReply, 'GET', base), base)
  const data = loaded.data
  const [partId, setPartId] = useState(1)
  const [values, setValues] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<Record<string, Status>>({})
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const valuesRef = useRef<Record<string, string>>({})
  const savedRef = useRef<Record<string, string>>({})
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const chains = useRef(new Map<string, Promise<boolean>>())
  const sending = useRef(false)

  // What the server holds is the starting point; a suggestion stays a suggestion until the person changes it.
  useEffect(() => {
    if (!data) return
    const have: Record<string, string> = {}
    for (const p of data.parts) for (const q of p.questions) have[q.id] = q.answer ?? ''
    savedRef.current = { ...have }
    valuesRef.current = { ...have, ...valuesRef.current }
    setValues(valuesRef.current)
    setSavedAt(data.savedAt)
  }, [data])

  const save = useCallback(
    (id: string): Promise<boolean> => {
      const run = async () => {
        const value = valuesRef.current[id] ?? ''
        if (savedRef.current[id] === value) return true
        try {
          await api(customerAnswerSaved, 'PUT', `${base}/answers/${id}`, { value })
          savedRef.current[id] = value
          setStatus((s) => ({ ...s, [id]: 'saved' }))
          setSavedAt(new Date().toISOString())
          return true
        } catch {
          setStatus((s) => ({ ...s, [id]: 'error' }))
          return false
        }
      }
      const next = (chains.current.get(id) ?? Promise.resolve(true)).then(run)
      chains.current.set(id, next)
      return next
    },
    [base],
  )

  // Leaving sends what is still waiting; closing the tab sends it with keepalive.
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const [id, timer] of [...pending]) {
        clearTimeout(timer)
        void save(id)
      }
      pending.clear()
    }
  }, [save])
  useEffect(() => {
    void warmCsrfToken()
    const flush = () => {
      for (const [id, timer] of [...timers.current]) {
        const value = valuesRef.current[id] ?? ''
        if (savedRef.current[id] !== value && !sendOnLeave('PUT', `${base}/answers/${id}`, { value }))
          continue
        clearTimeout(timer)
        timers.current.delete(id)
        savedRef.current[id] = value
      }
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [base])

  function change(id: string, value: string) {
    valuesRef.current = { ...valuesRef.current, [id]: value }
    setValues(valuesRef.current)
    setStatus((s) => ({ ...s, [id]: 'pending' }))
    const old = timers.current.get(id)
    if (old) clearTimeout(old)
    timers.current.set(
      id,
      setTimeout(() => void save(id), SAVE_MS),
    )
  }

  async function startAgents() {
    if (sending.current) return
    sending.current = true
    setStarting(true)
    setStartError(null)
    try {
      for (const [id, timer] of [...timers.current]) {
        clearTimeout(timer)
        timers.current.delete(id)
      }
      const results = await Promise.all(Object.keys(valuesRef.current).map((id) => save(id)))
      if (results.includes(false)) {
        setStartError('Some answers were not saved. Check your connection and try again.')
        return
      }
      await api(customerQuestionnaireFinished, 'POST', `${base}/finish`, {})
      router.push(`/b/${brandId}/order/starting`)
    } catch (e) {
      setStartError(words(e, 'We could not start your agents. Try again in a moment.'))
    } finally {
      sending.current = false
      setStarting(false)
    }
  }

  if (loaded.state === 'error') {
    const e = loaded.error
    return (
      <main id="content" className="page">
        {e instanceof ApiError && e.code === 'payment_needed' ? (
          <div className="callout" role="alert">
            <b>{words(e, '')}</b>
            <div className="mt-2">
              <Link className="btn sm" href={`/b/${brandId}/order/welcome`}>
                Back to your order
              </Link>
            </div>
          </div>
        ) : (
          <LoadError what="the questionnaire" error={e} onRetry={loaded.retry} />
        )}
      </main>
    )
  }
  if (!data) {
    return (
      <main id="content" className="page">
        <p className="sub">Loading…</p>
      </main>
    )
  }

  const filled = (q: Question) => (values[q.id] ?? q.answer ?? '').trim() !== ''
  const partDone = (p: Part) =>
    p.kind === 'accounts' ? p.done : p.questions.filter((q) => q.needed).every(filled)
  const part = data.parts.find((p) => p.id === partId) ?? data.parts[0]!
  const canStart = data.parts.every(partDone) && !data.finished
  const doneParts = data.parts.filter((p) => p.needed && partDone(p)).length
  const neededParts = data.parts.filter((p) => p.needed).length
  const index = data.parts.findIndex((p) => p.id === part.id)
  const last = index === data.parts.length - 1

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Tell us about your business</h1>
          <p>
            Paid and confirmed. Answer these and the agents start. Your answers are saved as you type, and you
            can leave and come back.
          </p>
        </div>
        <div className="actions">
          {savedAt ? <span className="tag ok plain">Saved {clock(savedAt)}</span> : null}
          <span className="phase">Self-serve</span>
        </div>
      </div>
      <OrderSteps
        current={3}
        notes={{
          ...(data.paid ? { 2: `Paid ${formatRupees(data.paid.totalInrMicros)}` } : {}),
          3: `${doneParts} of ${neededParts} parts`,
        }}
      />
      {data.finished ? (
        <div className="proposal top-gap-l" role="status">
          You finished the questionnaire. Your answers are saved as your confirmed facts, and everything the
          agents write rests on them. Next:{' '}
          <Link href={`/b/${brandId}/ideas`}>Ask for ideas and pictures</Link>
          {' · '}
          <Link href={`/b/${brandId}`}>Go to Home</Link>
          {' · '}
          <Link href={`/b/${brandId}/order/starting`}>See what is being set up</Link>
        </div>
      ) : null}
      <div className="cols top-gap-l">
        <div className="stack-l">
          <nav className="panel pad" aria-label="Questionnaire parts">
            <div className="seg" role="group">
              {data.parts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={p.id === part.id}
                  onClick={() => setPartId(p.id)}
                >
                  {p.id} {p.title}
                  {p.needed && partDone(p) ? ' ✓' : ''}
                </button>
              ))}
            </div>
            <p className="small sub top-gap-l">
              {neededNote(data.parts.filter((p) => p.needed).map((p) => p.id))} are needed before the agents
              start. The others make the work better, and you can answer them later.
              {data.paid && data.paid.labels.length > 0
                ? ` Parts shown because of what you bought: ${data.paid.labels.join(', ')}.`
                : ''}
            </p>
          </nav>
          <section className="panel pad" aria-labelledby="part-h">
            <div className="sec-head">
              <h2 id="part-h" className="head-18">
                {part.id} {part.title}
              </h2>
              <p>{part.blurb}</p>
            </div>
            {part.kind === 'accounts' ? (
              <div className="top-gap-l">
                <AccountsPart brandId={brandId} onChanged={loaded.refresh} />
              </div>
            ) : null}
            {part.questions.map((q) => {
              const value = values[q.id] ?? q.answer ?? ''
              const suggestion = q.suggestedAnswer
              const showSuggestion =
                suggestion !== null && (value === '' || value === suggestion) && !q.answer
              const field = `q-${q.id}`
              return (
                <div className="q" key={q.id}>
                  <div className="field">
                    <label htmlFor={field}>
                      {q.text}
                      {q.needed ? <span className="small sub"> (needed)</span> : null}
                    </label>
                    {q.options.length > 0 ? (
                      <div className="seg" role="group" aria-label={q.text}>
                        {q.options.map((o) => (
                          <button
                            key={o}
                            type="button"
                            aria-pressed={value === o}
                            disabled={data.finished}
                            onClick={() => change(q.id, value === o ? '' : o)}
                          >
                            {o}
                          </button>
                        ))}
                      </div>
                    ) : q.long ? (
                      <textarea
                        className="input"
                        id={field}
                        rows={3}
                        maxLength={MAX_ANSWER}
                        readOnly={data.finished}
                        value={value}
                        onChange={(e) => change(q.id, e.target.value)}
                      />
                    ) : (
                      <input
                        className="input"
                        id={field}
                        maxLength={MAX_ANSWER}
                        readOnly={data.finished}
                        value={value}
                        onChange={(e) => change(q.id, e.target.value)}
                      />
                    )}
                  </div>
                  <p className="why">
                    Why we ask: {q.why}{' '}
                    {status[q.id] === 'error' ? (
                      <span className="tag bad plain">Not saved. Change it again to retry.</span>
                    ) : showSuggestion ? (
                      <>
                        <span className="tag info plain">Suggested</span>{' '}
                        <button type="button" className="btn small" onClick={() => change(q.id, suggestion!)}>
                          Use “{suggestion!.length > 40 ? `${suggestion!.slice(0, 40)}…` : suggestion}”
                        </button>
                      </>
                    ) : !filled(q) ? (
                      'Not answered yet.'
                    ) : null}
                  </p>
                </div>
              )
            })}
            <div className="row top-gap-l">
              {index > 0 ? (
                <button className="btn" type="button" onClick={() => setPartId(data.parts[index - 1]!.id)}>
                  Back
                </button>
              ) : null}
              {!last ? (
                <button
                  className="btn primary"
                  type="button"
                  onClick={() => setPartId(data.parts[index + 1]!.id)}
                >
                  Next: {data.parts[index + 1]!.title}
                </button>
              ) : null}
              <span className="small sub">Saved as you type. You can leave and come back.</span>
            </div>
          </section>
        </div>
        <aside className="panel pad sticky" aria-label="Before the agents start">
          <h2 className="head-17">Before the agents start</h2>
          <ul className="list top-gap">
            {data.parts
              .filter((p) => p.needed)
              .map((p) => (
                <li key={p.id}>
                  <span className={`tag plain ${partDone(p) ? 'ok' : p.id === part.id ? 'warn' : ''}`}>
                    {partDone(p) ? 'Done' : p.id === part.id ? 'Now' : 'Needed'}
                  </span>
                  &nbsp;{p.id} {p.title}
                </li>
              ))}
          </ul>
          <p className="small sub gap-text">
            {doneParts} of {neededParts} needed parts done. You can answer the other parts after the agents
            start.
          </p>
          <button
            className="btn primary full"
            type="button"
            disabled={!canStart || starting}
            onClick={() => void startAgents()}
          >
            {starting ? 'Starting…' : 'Start my agents'}
          </button>
          {startError ? (
            <p className="small top-gap" role="alert">
              {startError}
            </p>
          ) : (
            <p className="small sub top-gap">
              {data.finished ? 'Already started.' : 'Unlocks when the needed parts are done.'}
            </p>
          )}
        </aside>
      </div>
    </main>
  )
}
