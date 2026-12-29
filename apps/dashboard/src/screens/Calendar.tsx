'use client'
import Link from 'next/link'
import { useState } from 'react'
import type { z } from 'zod'
import { ApiError, api } from '../api/client'
import { roleIn } from '../api/session'
import {
  autoPlanReply,
  contentPlanReply,
  planAgainReply,
  planStartedReply,
  slotActionReply,
} from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { LATE_NOTE } from './posting-words'
import { ColourKey, MonthTotals, MonthView } from './CalendarMonth'
import {
  NOTHING_THIS_DAY,
  NOTHING_THIS_WEEK,
  NOTHING_THIS_WEEK_VIEWER,
  PUBLISHING_LEGEND,
  SLOT_STATES,
  channelName,
  dayName,
  planAgainProblem,
  planProblem,
  plannedAgainMessage,
  plannedMessage,
  slotProblem,
  switchProblem,
  stopQuestion,
  weekName,
} from './content-words'

type Plan = z.infer<typeof contentPlanReply>['plans'][number]
type Slot = Plan['slots'][number]

const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

// Today in India (the platform's own clock for days), as YYYY-MM-DD.
const istToday = (): string => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

// The Monday of the week a day is in.
function mondayOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay() // 0 is Sunday
  return addDays(day, -((weekday + 6) % 7))
}

// A slot that is already stopped, or was not approved, has nothing to stop or move.
const STOPPABLE = new Set([
  'planned',
  'in_production',
  'awaiting_approval',
  'approved',
  'needs_decision',
  'held',
])

function SlotCard(props: {
  brandId: string
  slot: Slot
  // Today in India (YYYY-MM-DD): a ready post whose planned day is before it is late.
  today: string
  days: string[]
  canAct: boolean
  isOwner: boolean
  busy: boolean
  confirming: boolean
  picked: string
  onPick: (day: string) => void
  onMove: () => void
  onAskStop: () => void
  onStop: () => void
  onKeep: () => void
  onRestart: () => void
}) {
  const { slot } = props
  const state = SLOT_STATES[slot.state] ?? { label: slot.state, tone: '' }
  const stopped = slot.state === 'stopped'
  return (
    <li className="cal-slot">
      <div className="row wrap">
        <span className={`tag ${state.tone}`}>{state.label}</span>
        <span className="muted small">{channelName(slot.channel)}</span>
      </div>
      <b className="cal-topic">{slot.topic}</b>
      {slot.reason ? <div className="small slot-reason">{slot.reason}</div> : null}
      {slot.state === 'approved' && slot.day < props.today ? (
        <div className="small warntext" data-marker="late">
          {LATE_NOTE}
        </div>
      ) : null}
      {props.confirming ? (
        <div className="callout warn" role="group" aria-label="Stop this slot?">
          <p>{stopQuestion(slot.state)}</p>
          <div className="cal-actions">
            <button className="btn danger" type="button" disabled={props.busy} onClick={props.onStop}>
              Yes, stop this slot
            </button>
            <button className="btn" type="button" disabled={props.busy} onClick={props.onKeep}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <div className="cal-actions">
          {slot.itemId ? (
            <Link className="btn" href={`/b/${props.brandId}/inbox/${slot.itemId}`}>
              Open
            </Link>
          ) : null}
          {props.canAct && !stopped && props.days.length > 0 ? (
            <span className="cal-move">
              <label className="muted small" htmlFor={`move-day-${slot.id}`}>
                Move to
              </label>
              <select
                id={`move-day-${slot.id}`}
                className="input"
                value={props.picked}
                onChange={(event) => props.onPick(event.target.value)}
              >
                {props.days.map((d) => (
                  <option key={d} value={d}>
                    {dayName(d)}
                  </option>
                ))}
              </select>
              <button className="btn" type="button" disabled={props.busy} onClick={props.onMove}>
                Move
              </button>
            </span>
          ) : null}
          {props.canAct && STOPPABLE.has(slot.state) ? (
            <button className="btn ghost" type="button" disabled={props.busy} onClick={props.onAskStop}>
              Stop this slot
            </button>
          ) : null}
          {props.isOwner && stopped ? (
            <button className="btn primary" type="button" disabled={props.busy} onClick={props.onRestart}>
              Write it again
            </button>
          ) : null}
        </div>
      )}
    </li>
  )
}

// The week as a calendar: seven days, each with the slots planned for it. On a phone the days stack, one after the
// other. Moving a slot is a day picker (no dragging), stopping asks first and says what happens to the post, and
// only the platform owner can write a stopped slot again. A viewer reads it with no buttons.
export function CalendarScreen({ brandId, today }: { brandId: string; today?: string }) {
  const { session } = useShell()
  const role = roleIn(session, brandId)
  const canAct = role === 'owner' || role === 'brand_admin' || role === 'approver'
  const isOwner = role === 'owner'
  const now = today ?? istToday()
  const loaded = useLoad(() => api(contentPlanReply, 'GET', `/brands/${brandId}/content/plan`), brandId)
  // The week the person chose with the buttons; until then the week of today, or, when that week has no plan, the
  // next planned week (the plan is made for the coming Monday, so that is where a new plan is).
  const [chosen, setWeekStart] = useState<string | null>(null)
  // The month on show in the month view; null while the week view is up.
  const [month, setMonth] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  // The switch as last answered by the platform; until then it is what the plan said.
  const [auto, setAuto] = useState<boolean | null>(null)
  const [switching, setSwitching] = useState(false)

  // Plans the coming week (the platform picks it) and shows what was made.
  const planNext = async () => {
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

  const act = async (slotId: string, what: 'move' | 'stop' | 'restart', body: object) => {
    setBusy(true)
    setProblem(null)
    try {
      await api(slotActionReply, 'POST', `/brands/${brandId}/content/slots/${slotId}/${what}`, body)
      setConfirming(null)
      await loaded.refresh()
    } catch (error) {
      setProblem(slotProblem(error, what))
      setConfirming(null)
      if (error instanceof ApiError && error.status === 404) await loaded.refresh()
    } finally {
      setBusy(false)
    }
  }

  const planAgain = async (week: string) => {
    setBusy(true)
    setProblem(null)
    setDone(null)
    try {
      const reply = await api(planAgainReply, 'POST', `/brands/${brandId}/content/plan/replan`, {
        weekStart: week,
      })
      setDone(plannedAgainMessage(reply.slots, reply.planNote))
    } catch (error) {
      setProblem(planAgainProblem(error))
    } finally {
      setBusy(false)
      await loaded.refresh()
    }
  }

  const thisWeek = mondayOf(now)
  const planned = loaded.state === 'ready' ? loaded.data.plans.map((p) => p.weekStart) : []
  const weekStart =
    chosen ??
    (planned.includes(thisWeek) ? thisWeek : (planned.filter((w) => w > thisWeek).sort()[0] ?? thisWeek))
  const plan = loaded.state === 'ready' ? loaded.data.plans.find((p) => p.weekStart === weekStart) : undefined
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const allSlots = loaded.state === 'ready' ? loaded.data.plans.flatMap((p) => p.slots) : []

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Calendar</h1>
          <p>What is planned, waiting, approved and posted. Nothing goes out until you approve it.</p>
        </div>
        <div className="actions">
          <div className="seg" role="group" aria-label="View">
            <button type="button" aria-pressed={month === null} onClick={() => setMonth(null)}>
              Week
            </button>
            <button type="button" aria-pressed={month !== null} onClick={() => setMonth(now.slice(0, 7))}>
              Month
            </button>
          </div>
          {isOwner ? (
            <button className="btn primary" type="button" disabled={busy} onClick={() => void planNext()}>
              Plan next week
            </button>
          ) : null}
        </div>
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
        <LoadError what="the calendar" error={loaded.error} onRetry={loaded.retry} />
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
                    written until you press Plan next week.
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
          {month !== null ? (
            <MonthView
              month={month}
              slots={allSlots}
              onMonth={setMonth}
              onDay={(day) => {
                setWeekStart(mondayOf(day))
                setMonth(null)
              }}
            />
          ) : (
            <>
              <div className="cal-nav">
                <button className="btn" type="button" onClick={() => setWeekStart(addDays(weekStart, -7))}>
                  Previous
                </button>
                <button className="btn" type="button" onClick={() => setWeekStart(thisWeek)}>
                  This week
                </button>
                <button className="btn" type="button" onClick={() => setWeekStart(addDays(weekStart, 7))}>
                  Next
                </button>
                <h2 id="cal-week-name" className="h3 cal-week-name">
                  {weekName(weekStart)}
                </h2>
                {isOwner && plan?.canReplan ? (
                  <button
                    className="btn primary onb-touch"
                    type="button"
                    disabled={busy}
                    aria-describedby="cal-week-name"
                    onClick={() => void planAgain(weekStart)}
                  >
                    Plan the week again
                  </button>
                ) : null}
              </div>
              {plan?.planNote ? <div className="callout warn mb-4">{plan.planNote}</div> : null}
              {!plan ? (
                <div className="callout mb-4">{isOwner ? NOTHING_THIS_WEEK : NOTHING_THIS_WEEK_VIEWER}</div>
              ) : null}
              <div className="cal-week">
                {days.map((day) => {
                  const slots = plan?.slots.filter((s) => s.day === day) ?? []
                  return (
                    <section key={day} className="panel cal-day" data-day={day} aria-labelledby={`h-${day}`}>
                      <h3 id={`h-${day}`} className="cal-day-name">
                        {dayName(day)}
                      </h3>
                      {slots.length === 0 ? (
                        <p className="muted small">{NOTHING_THIS_DAY}</p>
                      ) : (
                        <ul className="cal-slots">
                          {slots.map((slot) => {
                            const others = days.filter((d) => d !== slot.day && d >= now)
                            return (
                              <SlotCard
                                key={slot.id}
                                brandId={brandId}
                                slot={slot}
                                today={now}
                                days={others}
                                canAct={canAct}
                                isOwner={isOwner}
                                busy={busy}
                                confirming={confirming === slot.id}
                                picked={picked[slot.id] ?? others[0] ?? ''}
                                onPick={(d) => setPicked({ ...picked, [slot.id]: d })}
                                onMove={() =>
                                  void act(slot.id, 'move', { day: picked[slot.id] ?? others[0] ?? '' })
                                }
                                onAskStop={() => setConfirming(slot.id)}
                                onStop={() => void act(slot.id, 'stop', {})}
                                onKeep={() => setConfirming(null)}
                                onRestart={() => void act(slot.id, 'restart', {})}
                              />
                            )
                          })}
                        </ul>
                      )}
                    </section>
                  )
                })}
              </div>
            </>
          )}
          <ColourKey />
          <MonthTotals slots={allSlots} month={now.slice(0, 7)} />
          <p className="muted small mt-4">{PUBLISHING_LEGEND}</p>
        </>
      ) : null}
    </main>
  )
}
