'use client'
import Link from 'next/link'
import { useState } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { roleIn } from '../api/session'
import { autoPlanReply, contentPlanReply, planAgainReply, planStartedReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import {
  NOTHING_PLANNED,
  SLOT_STATES,
  channelName,
  dayName,
  planAgainProblem,
  planProblem,
  plannedAgainMessage,
  plannedMessage,
  switchProblem,
  weekName,
} from './content-words'

type Slot = z.infer<typeof contentPlanReply>['plans'][number]['slots'][number]

function SlotRow({ brandId, slot }: { brandId: string; slot: Slot }) {
  const state = SLOT_STATES[slot.state] ?? { label: slot.state, tone: '' }
  return (
    <li className="slot">
      <div className="slot-main">
        <b>{slot.topic}</b>
        <div className="muted small">{`${dayName(slot.day)} · ${channelName(slot.channel)} · ${slot.theme}`}</div>
        {slot.reason ? <div className="small slot-reason">{slot.reason}</div> : null}
      </div>
      <div className="slot-side">
        <span className={`tag ${state.tone}`}>{state.label}</span>
        {slot.itemId ? (
          <Link className="btn sm" href={`/b/${brandId}/inbox/${slot.itemId}`}>
            Open the post
          </Link>
        ) : null}
      </div>
    </li>
  )
}

// What is planned, week by week, and the two things the owner can do: plan the coming week, and let the platform
// plan every week by itself. Everyone who may see content reads the plan; only the owner changes it.
export function ContentScreen({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const isOwner = roleIn(session, brandId) === 'owner'
  const loaded = useLoad(() => api(contentPlanReply, 'GET', `/brands/${brandId}/content/plan`), brandId)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // The switch as last answered by the platform; until then it is what the plan said.
  const [auto, setAuto] = useState<boolean | null>(null)
  const [switching, setSwitching] = useState(false)

  const plan = async () => {
    setBusy(true)
    setDone(null)
    setProblem(null)
    try {
      const reply = await api(planStartedReply, 'POST', `/brands/${brandId}/content/plan`, {})
      setDone(plannedMessage(reply.slots, reply.alreadyPlanned, reply.restarted))
      await loaded.refresh()
    } catch (error) {
      setProblem(planProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const planAgain = async (weekStart: string) => {
    setBusy(true)
    setDone(null)
    setProblem(null)
    try {
      const reply = await api(planAgainReply, 'POST', `/brands/${brandId}/content/plan/replan`, { weekStart })
      setDone(plannedAgainMessage(reply.slots, reply.planNote))
    } catch (error) {
      setProblem(planAgainProblem(error))
    } finally {
      setBusy(false)
      await loaded.refresh()
    }
  }

  const flip = async (enabled: boolean) => {
    setSwitching(true)
    setProblem(null)
    try {
      const reply = await api(autoPlanReply, 'PUT', `/brands/${brandId}/content/auto-plan`, { enabled })
      setAuto(reply.autoPlan)
    } catch (error) {
      setProblem(switchProblem(error))
    } finally {
      setSwitching(false)
    }
  }

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Content</h1>
          <p>The posts planned for each week. Nothing goes out until you approve it.</p>
        </div>
        {isOwner ? (
          <div className="actions">
            <button className="btn primary" type="button" disabled={busy} onClick={() => void plan()}>
              Plan the week
            </button>
          </div>
        ) : null}
      </div>
      {done ? (
        <div className="callout ok mb-4" role="status">
          {done}
        </div>
      ) : null}
      {problem ? (
        <div className="callout danger mb-4" role="alert">
          {problem}
        </div>
      ) : null}
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="the content plan" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' ? (
        <>
          {loaded.data.autoPlanNote ? (
            <div className="callout warn mb-4">{loaded.data.autoPlanNote}</div>
          ) : null}
          <div className="panel pad mb-4">
            {isOwner ? (
              <label className="auto-switch" htmlFor="auto-plan">
                <input
                  id="auto-plan"
                  type="checkbox"
                  role="switch"
                  checked={auto ?? loaded.data.autoPlan}
                  disabled={switching}
                  onChange={(event) => void flip(event.target.checked)}
                />
                <span>
                  <b>Plan every week by itself</b>
                  <span className="block muted small">
                    Each week the next week is planned and written for you to approve. Off means nothing is
                    written until you press Plan the week.
                  </span>
                </span>
              </label>
            ) : (
              <p>
                <b>{`Planning every week by itself: ${(auto ?? loaded.data.autoPlan) ? 'on' : 'off'}`}</b>
                <span className="block muted small">Only the platform owner can change this.</span>
              </p>
            )}
          </div>
          {loaded.data.plans.length === 0 ? (
            <Empty title={NOTHING_PLANNED} />
          ) : (
            <div className="stack-l">
              {loaded.data.plans.map((week) => (
                <section key={week.id} className="panel" aria-labelledby={`week-${week.id}`}>
                  <div className="ph">
                    <h2 id={`week-${week.id}`} className="h3">
                      {weekName(week.weekStart)}
                    </h2>
                    {isOwner && week.canReplan ? (
                      <button
                        className="btn primary onb-touch"
                        type="button"
                        disabled={busy}
                        aria-describedby={`week-${week.id}`}
                        onClick={() => void planAgain(week.weekStart)}
                      >
                        Plan the week again
                      </button>
                    ) : null}
                  </div>
                  {week.planNote ? <div className="callout warn mb-4">{week.planNote}</div> : null}
                  <ul className="list slots">
                    {week.slots.map((slot) => (
                      <SlotRow key={slot.id} brandId={brandId} slot={slot} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      ) : null}
    </main>
  )
}
