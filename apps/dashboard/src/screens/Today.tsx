'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { planStartedReply, todayReply, type todayCard } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { Caption } from './Caption'
import { planProblem, plannedMessage } from './content-words'
import { waitedFor } from './format'
import { LATE_NOTE, plannedDay, postedLine } from './posting-words'
import { approveBulk, approveShown, undoApproval, type BulkCard } from './item-actions'
import {
  ALL_APPROVED,
  BULK_HINT,
  BULK_TEXT_MAX,
  CHANGED_SINCE,
  EMPTY_IDLE,
  EMPTY_NO_PLAN,
  EMPTY_NO_PLAN_VIEWER,
  HIDE_TEXT,
  PASSED,
  POSTED_HEADING,
  READY_HEADING,
  READY_SUB,
  readyMoreLine,
  SHOW_TEXT,
  UNDO_HINT,
  bulkButton,
  bulkQuestion,
  bulkYes,
  emptyBeingWritten,
  moreLine,
  needsDecision,
  skippedLine,
  todayProblem,
  waitingLine,
} from './today-words'

type Card = z.infer<typeof todayCard>
type Today = z.infer<typeof todayReply>

// A card the person can act on with one tap: it names its post and the exact version and hash it showed.
interface Actionable extends Card {
  itemId: string
  versionId: string
  hash: string
  hashScheme: string
}
const actionable = (c: Card): c is Actionable =>
  c.itemId !== null && c.versionId !== null && c.hash !== null && c.hashScheme !== null

function Picture({ card }: { card: Card }) {
  return card.picture ? (
    // The picture is an address the platform serves as an inert image; nothing inside it can run.
    <img className="today-pic" src={card.picture} alt={card.title} loading="lazy" />
  ) : card.video ? (
    <div className="today-pic today-nopic muted small" data-picture="video">
      A video. Open the post to watch it.
    </div>
  ) : (
    <div className="today-pic today-nopic muted small" aria-hidden="true" />
  )
}

// Everything an approval of the post covers, whole: the caption as written (its line breaks kept), the hashtags and
// the call to action. What is approved is what is on screen.
export function PostText({ card }: { card: Card }) {
  return (
    <>
      {card.caption ? <Caption className="today-caption" text={card.caption} /> : null}
      {card.hashtags.length > 0 ? (
        <p className="small today-line">
          <span className="strong">Hashtags:</span> {card.hashtags.join(' ')}
        </p>
      ) : null}
      {card.callToAction ? (
        <p className="small today-line">
          <span className="strong">What the reader should do:</span> {card.callToAction}
        </p>
      ) : null}
    </>
  )
}

function CardRow(props: {
  brandId: string
  card: Card
  now: number
  canApprove: boolean
  busy: boolean
  note: string | null
  onApprove: (card: Actionable) => void
}) {
  const { card, brandId } = props
  const passed = card.check.passed
  return (
    <li className="panel pad today-card" data-item={card.itemId ?? undefined}>
      <Picture card={card} />
      <div className="today-main">
        <b className="today-title">{card.title}</b>
        <PostText card={card} />
        <div className="row wrap">
          <span className={`tag ${passed ? 'ok' : 'danger'}`}>
            {passed ? PASSED : needsDecision(card.check.reason)}
          </span>
          <span className="muted small">{`Waiting ${waitedFor(card.waitingSince, props.now)}`}</span>
        </div>
        {card.afterComment ? (
          <span className="tag ok new-after-comment" data-marker="after-comment">
            New version after your comment
          </span>
        ) : null}
        {card.video ? (
          <p className="small warntext" data-warning="video">
            Your own video. Open the post and watch it before you approve.
          </p>
        ) : card.finished ? (
          <p className="small warntext" data-warning="finished">
            Check the words in the picture yourself.
          </p>
        ) : null}
        {card.warning ? (
          <p className="small warntext" data-warning="photo">
            {card.warning.startsWith('No photo yet') ? 'No photo yet' : card.warning}
          </p>
        ) : null}
        {props.note ? (
          <p className="small" role="status">
            {props.note}
          </p>
        ) : null}
        <div className="today-actions">
          {props.canApprove && card.oneTap && actionable(card) ? (
            <button
              className="btn primary"
              type="button"
              disabled={props.busy}
              onClick={() => props.onApprove(card)}
            >
              Approve
            </button>
          ) : null}
          {card.itemId ? (
            <Link className="btn sm" href={`/b/${brandId}/inbox/${card.itemId}`}>
              Look closer
            </Link>
          ) : (
            <Link className="btn sm" href={`/b/${brandId}/calendar`}>
              Open the plan
            </Link>
          )}
        </div>
      </div>
    </li>
  )
}

function ApprovedRow(props: { card: Card; busy: boolean; note: string | null; onUndo: () => void }) {
  return (
    <li className="panel pad today-card today-done" data-item={props.card.itemId ?? undefined}>
      <Picture card={props.card} />
      <div className="today-main">
        <b className="today-title">{props.card.title}</b>
        <p>
          <span className="tag ok">Approved.</span> <span className="muted small">{UNDO_HINT}</span>
        </p>
        {props.note ? (
          <p className="small" role="alert">
            {props.note}
          </p>
        ) : null}
        <div className="today-actions">
          <button className="btn sm" type="button" disabled={props.busy} onClick={props.onUndo}>
            Undo
          </button>
        </div>
      </div>
    </li>
  )
}

type Ready = Today['ready'][number]
type Posted = Today['posted'][number]

// The owner's daily to-do: approved posts that still have to be posted by hand. A late one says so gently.
function ReadyList({ brandId, ready, more }: { brandId: string; ready: Ready[]; more: number }) {
  if (ready.length === 0) return null
  return (
    <section className="stack" aria-labelledby="h-today-ready" data-testid="today-ready">
      <div>
        <h2 id="h-today-ready" className="subhead">
          {`${READY_HEADING} (${ready.length + more})`}
        </h2>
        <p className="muted small">{READY_SUB}</p>
      </div>
      <ul className="today-ready">
        {ready.map((post) => (
          <li key={post.itemId} className="panel pad today-ready-row" data-item={post.itemId}>
            {post.picture ? (
              <img className="today-ready-pic" src={post.picture} alt="" loading="lazy" />
            ) : (
              <div className="today-ready-pic" aria-hidden={post.video ? undefined : 'true'}>
                {post.video ? <span className="muted small">Video</span> : null}
              </div>
            )}
            <div className="today-main">
              <b className="today-title">{post.title}</b>
              <span className="muted small">
                {[post.channel, post.day ? `planned ${plannedDay(post.day)}` : null]
                  .filter((part) => part !== null && part !== '')
                  .join(' · ')}
              </span>
              {post.late ? (
                <span className="small warntext" data-marker="late">
                  {LATE_NOTE}
                </span>
              ) : null}
            </div>
            <Link className="btn primary" href={`/b/${brandId}/inbox/${post.itemId}`}>
              Post it
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="muted small">{readyMoreLine(more)}</p> : null}
    </section>
  )
}

function PostedList({ brandId, posted }: { brandId: string; posted: Posted[] }) {
  if (posted.length === 0) return null
  return (
    <section className="stack" aria-labelledby="h-today-posted" data-testid="today-posted">
      <h2 id="h-today-posted" className="subhead">
        {POSTED_HEADING}
      </h2>
      <ul className="list">
        {posted.map((post) => (
          <li key={post.itemId} className="row wrap">
            <Link href={`/b/${brandId}/inbox/${post.itemId}`}>{post.title}</Link>
            <span className="tag ok">Posted</span>
            <span className="muted small">{postedLine(post.postedAt)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Empty({
  today,
  isOwner,
  busy,
  onPlan,
}: {
  today: Today
  isOwner: boolean
  busy: boolean
  onPlan: () => void
}) {
  if (today.beingWritten > 0) return <p className="sub">{emptyBeingWritten(today.beingWritten)}</p>
  if (!today.plannedThisWeek)
    return (
      <div className="stack">
        <p className="sub">{isOwner ? EMPTY_NO_PLAN : EMPTY_NO_PLAN_VIEWER}</p>
        {isOwner ? (
          <div>
            <button className="btn primary" type="button" disabled={busy} onClick={onPlan}>
              Plan next week
            </button>
          </div>
        ) : null}
      </div>
    )
  return <p className="sub">{EMPTY_IDLE}</p>
}

// What waits for the person today (app-flow 4.1): one card per post with its picture, its summary and the check
// result, Approve and Look closer; one button for every post that passed, behind one question; and Undo for what
// was just approved, while nothing has been sent.
export function TodayBlock({
  brandId,
  isOwner,
  canApprove,
  now: shownAt,
  onDecided,
  onLoaded,
}: {
  brandId: string
  isOwner: boolean
  canApprove: boolean
  // The moment the waiting times are counted to; the clock when left out.
  now?: number
  // Called after a decision, so the shell can read the overdue list again.
  onDecided?: () => void
  // Called once the cards are read (or could not be), so what follows on the page may appear.
  onLoaded?: () => void
}) {
  const loaded = useLoad(() => api(todayReply, 'GET', `/brands/${brandId}/content/today`), brandId)
  // The cards approved during this visit, in the order they were approved; they stay as "Approved. Undo".
  const [approved, setApproved] = useState<Card[]>([])
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  // The posts whose text the question shows, when it lists more than BULK_TEXT_MAX of them.
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [skipped, setSkipped] = useState<Array<{ title: string; message: string }> | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [planning, setPlanning] = useState(false)
  const [planned, setPlanned] = useState<string | null>(null)
  useEffect(() => {
    if (loaded.state !== 'loading') onLoaded?.()
  }, [loaded.state, onLoaded])

  const note = (itemId: string, text: string | null) =>
    setNotes((now) => {
      const next = { ...now }
      if (text) next[itemId] = text
      else delete next[itemId]
      return next
    })
  const decided = () => onDecided?.()

  if (loaded.state === 'loading') return <p className="muted today-loading">Loading…</p>
  if (loaded.state === 'error')
    return <LoadError what="what is waiting for you" error={loaded.error} onRetry={loaded.retry} />
  const today = loaded.data
  const now = shownAt ?? Date.now()
  const isApproved = (c: Card) => c.itemId !== null && approved.some((a) => a.itemId === c.itemId)
  const waiting = today.cards.filter((c) => !isApproved(c))
  const oneTap = waiting.filter((c): c is Actionable => c.oneTap && c.check.passed && actionable(c))
  const showBulk = canApprove && today.bulk.allowed && oneTap.length >= 2
  const count = waiting.length + today.more
  // Approved cards that the latest read no longer lists go after the rest.
  const gone = approved.filter((a) => !today.cards.some((c) => c.itemId === a.itemId))

  const approve = async (card: Actionable) => {
    setBusyId(card.itemId)
    note(card.itemId, null)
    try {
      const outcome = await approveShown(brandId, card.itemId, {
        id: card.versionId,
        hash: card.hash,
        hashScheme: card.hashScheme,
      })
      if (outcome.kind === 'approved') {
        setApproved((now) => [...now, card])
      } else {
        note(card.itemId, CHANGED_SINCE)
        await loaded.refresh()
      }
      decided()
    } catch (error) {
      note(card.itemId, todayProblem(error))
    } finally {
      setBusyId(null)
    }
  }

  const undo = async (card: Card) => {
    if (!card.itemId || !card.versionId) return
    setBusyId(card.itemId)
    note(card.itemId, null)
    try {
      await undoApproval(brandId, card.itemId, { id: card.versionId })
      setApproved((now) => now.filter((a) => a.itemId !== card.itemId))
      await loaded.refresh()
      decided()
    } catch (error) {
      note(card.itemId, todayProblem(error))
    } finally {
      setBusyId(null)
    }
  }

  const approveAll = async () => {
    setBulkBusy(true)
    setProblem(null)
    setSkipped(null)
    try {
      const cards: BulkCard[] = oneTap.map((c) => ({
        itemId: c.itemId,
        versionId: c.versionId,
        hash: c.hash,
        hashScheme: c.hashScheme,
      }))
      const reply = await approveBulk(brandId, cards)
      const done = new Set(reply.approved.map((a) => a.itemId))
      setApproved((was) => [...was, ...oneTap.filter((c) => done.has(c.itemId))])
      const titleOf = (id: string) => today.cards.find((c) => c.itemId === id)?.title ?? 'A post'
      setSkipped(
        reply.skipped.length > 0
          ? reply.skipped.map((s) => ({ title: titleOf(s.itemId), message: s.message }))
          : null,
      )
      setAsking(false)
      decided()
      if (reply.skipped.length > 0) await loaded.refresh()
    } catch (error) {
      setProblem(todayProblem(error))
      // The answer may never have come although the core approved some: show what the core holds now.
      await loaded.refresh().catch(() => undefined)
    } finally {
      setBulkBusy(false)
    }
  }

  const plan = async () => {
    setPlanning(true)
    setProblem(null)
    setPlanned(null)
    try {
      const reply = await api(planStartedReply, 'POST', `/brands/${brandId}/content/plan`, {})
      setPlanned(plannedMessage(reply.slots, reply.alreadyPlanned, reply.restarted))
      await loaded.refresh()
    } catch (error) {
      setProblem(planProblem(error))
    } finally {
      setPlanning(false)
    }
  }

  const nothing = waiting.length === 0 && today.more === 0
  return (
    <div className="stack">
      {today.autoPlanNote ? <div className="callout warn">{today.autoPlanNote}</div> : null}
      {problem ? (
        <div className="callout danger" role="alert">
          {problem}
        </div>
      ) : null}
      {planned ? (
        <div className="callout ok" role="status">
          {planned}
        </div>
      ) : null}
      {skipped ? (
        <div className="callout warn" role="status">
          <b>{skippedLine(skipped.length)}</b>
          <ul className="today-skipped">
            {skipped.map((s, i) => (
              <li key={`${i}-${s.title}`}>{`${s.title}: ${s.message}`}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {!nothing ? (
        <div className="today-head">
          <p className="strong">{waitingLine(count)}</p>
          {showBulk && !asking ? (
            <button className="btn primary" type="button" onClick={() => setAsking(true)}>
              {bulkButton(oneTap.length)}
            </button>
          ) : null}
        </div>
      ) : approved.length > 0 ? (
        <p className="sub">{ALL_APPROVED}</p>
      ) : null}

      {asking ? (
        <div className="panel pad stack" role="group" aria-label="Approve all that passed">
          <b>{bulkQuestion(oneTap.length)}</b>
          <ul className="today-bulk-list">
            {oneTap.map((c) => {
              const showText = oneTap.length <= BULK_TEXT_MAX || opened.has(c.itemId)
              return (
                <li key={c.itemId} className="today-bulk-item">
                  <b>{c.title}</b>
                  {showText ? <PostText card={c} /> : null}
                  {oneTap.length > BULK_TEXT_MAX ? (
                    <button
                      className="btn ghost today-bulk-toggle"
                      type="button"
                      onClick={() =>
                        setOpened((was) => {
                          const next = new Set(was)
                          if (next.has(c.itemId)) next.delete(c.itemId)
                          else next.add(c.itemId)
                          return next
                        })
                      }
                    >
                      {showText ? HIDE_TEXT : SHOW_TEXT}
                    </button>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <p className="muted small">{BULK_HINT}</p>
          <div className="today-actions">
            <button className="btn ok" type="button" disabled={bulkBusy} onClick={() => void approveAll()}>
              {bulkYes(oneTap.length)}
            </button>
            <button className="btn" type="button" disabled={bulkBusy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {today.cards.length > 0 || gone.length > 0 ? (
        <ul className="today-list">
          {today.cards.map((c, i) =>
            isApproved(c) ? (
              <ApprovedRow
                key={c.itemId ?? i}
                card={c}
                busy={busyId === c.itemId}
                note={c.itemId ? (notes[c.itemId] ?? null) : null}
                onUndo={() => void undo(c)}
              />
            ) : (
              <CardRow
                key={c.itemId ?? `slot-${i}`}
                brandId={brandId}
                card={c}
                now={now}
                canApprove={canApprove}
                busy={busyId === c.itemId || bulkBusy}
                note={c.itemId ? (notes[c.itemId] ?? null) : null}
                onApprove={(card) => void approve(card)}
              />
            ),
          )}
          {gone.map((c) => (
            <ApprovedRow
              key={c.itemId}
              card={c}
              busy={busyId === c.itemId}
              note={c.itemId ? (notes[c.itemId] ?? null) : null}
              onUndo={() => void undo(c)}
            />
          ))}
        </ul>
      ) : null}

      {today.more > 0 ? <p className="muted small">{moreLine(today.more)}</p> : null}

      {nothing && approved.length === 0 ? (
        <Empty today={today} isOwner={isOwner} busy={planning} onPlan={() => void plan()} />
      ) : null}

      <ReadyList brandId={brandId} ready={today.ready} more={today.readyMore} />
      <PostedList brandId={brandId} posted={today.posted} />
    </div>
  )
}
