'use client'
import Link from 'next/link'
import { useState } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { contentListReply, todayReply, type contentListItem, type todayCard } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { useFrame } from '../frame/frame-context'
import { LoadError } from '../frame/LoadError'
import { MoneyDecisions } from './MoneyDecisions'
import {
  AFTER_COMMENT,
  EMPTY_TEXT,
  EMPTY_TITLE,
  FINISHED_NOTE,
  INTRO,
  NEEDS_SUB,
  NEEDS_TITLE,
  PASSED,
  READY_SUB,
  READY_TITLE,
  TITLE,
  UNDO_FAILED,
  VIDEO_NOTE,
  approveButton,
  approvedLine,
  leftLine,
  moreLine,
  sourceOf,
} from './approvals-words'
import { waitedFor, words } from './format'
import { approveBulk, undoApproval, type BulkCard } from './item-actions'
import { plannedDay } from './posting-words'
import { PostText } from './Today'
import { needsDecision, todayProblem } from './today-words'

type Card = z.infer<typeof todayCard>

// A card the person can approve here: it names its post and the exact version and hash it showed.
interface Actionable extends Card {
  itemId: string
  versionId: string
  hash: string
  hashScheme: string
}
const actionable = (c: Card): c is Actionable =>
  c.itemId !== null && c.versionId !== null && c.hash !== null && c.hashScheme !== null

// A social post that passed every check: it can be approved together with the others. Anything else (a brief, a
// slot with no post, a post that failed) is read and decided on its own.
const isReady = (c: Card): boolean => c.kind === 'social_post' && c.check.passed && c.itemId !== null

function Thumb({ card }: { card: Card }) {
  return card.picture ? (
    // The picture is an address the platform serves as an inert image; nothing inside it can run.
    <img className="ap-thumb" src={card.picture} alt="" loading="lazy" />
  ) : (
    <div className="ap-thumb ap-nopic muted small" aria-hidden={card.video ? undefined : 'true'}>
      {card.video ? 'Video' : null}
    </div>
  )
}

// The title opens the post, as the Open button does; a slot with no post has nothing to open.
function titleOf(brandId: string, card: Card) {
  return card.itemId ? (
    <Link className="inherit" href={`/b/${brandId}/inbox/${card.itemId}`}>
      {card.title}
    </Link>
  ) : (
    card.title
  )
}

function ReadyRow(props: {
  brandId: string
  card: Card
  now: number
  ticked: boolean
  canTick: boolean
  onTick: () => void
}) {
  const { card, brandId } = props
  const meta = [
    card.channel ? words(card.channel) : null,
    card.day ? plannedDay(card.day) : null,
    sourceOf(card),
  ]
    .filter((part) => part !== null && part !== '')
    .join(' · ')
  return (
    <li className="panel pad ap-row" data-item={card.itemId ?? undefined}>
      {props.canTick ? (
        <input
          type="checkbox"
          className="ap-tick"
          checked={props.ticked}
          onChange={props.onTick}
          aria-label={`Approve ${card.title}`}
        />
      ) : (
        <span className="ap-tick" aria-hidden="true" />
      )}
      <Thumb card={card} />
      <div className="today-main">
        <b className="today-title">{titleOf(brandId, card)}</b>
        <span className="muted small">{meta}</span>
        <PostText card={card} />
        <div className="row wrap">
          <span className="tag ok">{PASSED}</span>
          {card.overdue ? (
            <span className="tag danger">{`Overdue · ${waitedFor(card.waitingSince, props.now)}`}</span>
          ) : (
            <span className="muted small">{`Waiting ${waitedFor(card.waitingSince, props.now)}`}</span>
          )}
          {card.afterComment ? (
            <span className="tag ok new-after-comment" data-marker="after-comment">
              {AFTER_COMMENT}
            </span>
          ) : null}
        </div>
        {card.video ? (
          <p className="small warntext" data-warning="video">
            {`Your own video. ${VIDEO_NOTE}`}
          </p>
        ) : card.finished ? (
          <p className="small warntext" data-warning="finished">
            {FINISHED_NOTE}
          </p>
        ) : null}
        {card.warning ? (
          <p className="small warntext" data-warning="photo">
            {card.warning.startsWith('No photo yet') ? 'No photo yet' : card.warning}
          </p>
        ) : null}
      </div>
      <Link className="btn sm" href={`/b/${brandId}/inbox/${card.itemId}`}>
        Open
      </Link>
    </li>
  )
}

function NeedsRow({ brandId, card, now }: { brandId: string; card: Card; now: number }) {
  return (
    <li className="panel pad ap-row ap-row-plain" data-item={card.itemId ?? undefined}>
      <div className="today-main">
        <b className="today-title">{titleOf(brandId, card)}</b>
        {card.kind !== 'social_post' ? <span className="muted small">{words(card.kind)}</span> : null}
        <div className="row wrap">
          {card.check.passed ? (
            <span className={`tag ${card.overdue ? 'danger' : 'warn'}`}>
              {`${card.overdue ? 'Overdue' : 'Waiting'} · ${waitedFor(card.waitingSince, now)}`}
            </span>
          ) : (
            <span className="tag danger">{needsDecision(card.check.reason)}</span>
          )}
          {card.afterComment ? (
            <span className="tag ok new-after-comment" data-marker="after-comment">
              {AFTER_COMMENT}
            </span>
          ) : null}
        </div>
      </div>
      {card.itemId ? (
        <Link className="btn sm" href={`/b/${brandId}/inbox/${card.itemId}`}>
          Open
        </Link>
      ) : (
        <Link className="btn sm" href={`/b/${brandId}/calendar`}>
          Open the plan
        </Link>
      )}
    </li>
  )
}

type Other = z.infer<typeof contentListItem>

// Anything that waits for a decision and is not a post card above: a summary, a brief, a report, an item whose checks
// failed. Everyone who may read the business's content sees these, a viewer included (read only), oldest first.
function OtherItems({ brandId, items, now }: { brandId: string; items: Other[]; now: number }) {
  const since = (i: Other) => i.requestedAt ?? i.createdAt ?? ''
  const sorted = [...items].sort((a, b) => since(a).localeCompare(since(b)) || a.id.localeCompare(b.id))
  return (
    <section className="stack" aria-labelledby="h-ap-other">
      <div>
        <h2 id="h-ap-other" className="subhead">
          Other items waiting
        </h2>
        <p className="muted small">
          Items that are not posts. Nothing here goes live until it is approved. Items that wait too long are
          marked overdue; they are never approved by silence.
        </p>
      </div>
      <div className="panel">
        <ul className="inbox plain">
          {sorted.map((item) => {
            const from = since(item)
            const wait = from ? waitedFor(from, now) : 'unknown'
            return (
              <li key={item.id} className={item.overdue ? 'late' : undefined}>
                <div>
                  <b>
                    <Link className="inherit" href={`/b/${brandId}/inbox/${item.id}`}>
                      {item.title ?? 'Untitled item'}
                    </Link>
                  </b>
                  <div className="muted small">
                    {words(item.kind)}
                    {item.number ? ` · version ${item.number}` : null}
                  </div>
                </div>
                <div className="right">
                  {item.state === 'check_failed' ? (
                    <span className="tag danger">{`Checks failed · ${wait}`}</span>
                  ) : item.overdue ? (
                    <span className="tag danger">{`Overdue · ${wait}`}</span>
                  ) : (
                    <span className="tag warn">{`Waiting · ${wait}`}</span>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

export function ApprovalsScreen({
  brandId,
  canApprove,
  mayDecideMoney = false,
}: {
  brandId: string
  canApprove: boolean
  mayDecideMoney?: boolean
}) {
  // The post cards are for those who may approve; a person who may only read has none (and the platform would refuse).
  const loaded = useLoad(
    () => (canApprove ? api(todayReply, 'GET', `/brands/${brandId}/content/today`) : Promise.resolve(null)),
    `${brandId}:${canApprove}`,
  )
  const waiting = useLoad(
    () => api(contentListReply, 'GET', `/brands/${brandId}/content?state=awaiting_approval&order=oldest`),
    `${brandId}:waiting`,
  )
  const failed = useLoad(
    () => api(contentListReply, 'GET', `/brands/${brandId}/content?state=check_failed&order=oldest`),
    `${brandId}:failed`,
  )
  const { refreshStatus } = useFrame()
  // The posts the person un-ticked; every post that can be approved here starts ticked.
  const [off, setOff] = useState<Set<string>>(new Set())
  // What was approved during this visit, so Undo can take it back while nothing has been posted.
  const [done, setDone] = useState<Actionable[]>([])
  const [left, setLeft] = useState<Array<{ title: string; message: string }> | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const header = (
    <div className="page-head">
      <div>
        <h1>{TITLE}</h1>
        <p>{INTRO}</p>
      </div>
    </div>
  )

  if (loaded.state === 'loading' || waiting.state === 'loading' || failed.state === 'loading')
    return (
      <main id="content" className="page">
        {header}
        <p className="muted">Loading…</p>
      </main>
    )
  if (loaded.state === 'error')
    return (
      <main id="content" className="page">
        {header}
        <LoadError what="what is waiting for you" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )

  const today = loaded.data ?? { cards: [], more: 0 }
  const now = Date.now()
  const shown = new Set(today.cards.map((c) => c.itemId).filter((id): id is string => id !== null))
  const others =
    waiting.state === 'ready' && failed.state === 'ready'
      ? [...waiting.data.items, ...failed.data.items].filter((i) => !shown.has(i.id))
      : []
  const ready = today.cards.filter(isReady)
  const needs = today.cards.filter((c) => !isReady(c))
  const ticks = canApprove ? ready.filter((c): c is Actionable => c.oneTap && actionable(c)) : []
  const chosen = ticks.filter((c) => !off.has(c.itemId))
  const nothing = today.cards.length === 0 && today.more === 0 && others.length === 0 && canApprove

  const approveChosen = async () => {
    setBusy(true)
    setProblem(null)
    setLeft(null)
    try {
      const cards: BulkCard[] = chosen.map((c) => ({
        itemId: c.itemId,
        versionId: c.versionId,
        hash: c.hash,
        hashScheme: c.hashScheme,
      }))
      const reply = await approveBulk(brandId, cards)
      const approved = new Set(reply.approved.map((a) => a.itemId))
      setDone((was) => [...was, ...chosen.filter((c) => approved.has(c.itemId))])
      const titleOf = (id: string) => today.cards.find((c) => c.itemId === id)?.title ?? 'A post'
      setLeft(
        reply.skipped.length > 0
          ? reply.skipped.map((s) => ({ title: titleOf(s.itemId), message: s.message }))
          : null,
      )
      await loaded.refresh()
    } catch (error) {
      setProblem(todayProblem(error))
      // The answer may never have come although the core approved some: show what the core holds now.
      await loaded.refresh().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }

  const undoAll = async () => {
    setBusy(true)
    setProblem(null)
    const stuck: Actionable[] = []
    for (const card of done) {
      try {
        await undoApproval(brandId, card.itemId, { id: card.versionId })
      } catch {
        stuck.push(card)
      }
    }
    setDone(stuck)
    if (stuck.length > 0)
      setProblem(`${stuck.map((c) => c.title).join(', ')} ${UNDO_FAILED}. Open the post to take it back.`)
    await loaded.refresh().catch(() => undefined)
    setBusy(false)
  }

  return (
    <main id="content" className="page">
      {header}
      <div className="stack">
        {problem ? (
          <div className="callout danger" role="alert">
            {problem}
          </div>
        ) : null}
        {done.length > 0 ? (
          <div className="callout ok ap-done" role="status">
            <span>{approvedLine(done.length)}</span>
            <button className="btn sm" type="button" disabled={busy} onClick={() => void undoAll()}>
              Undo
            </button>
          </div>
        ) : null}
        {left ? (
          <div className="callout warn" role="status">
            <b>{leftLine(left.length)}</b>
            <ul className="today-skipped">
              {left.map((s, i) => (
                <li key={`${i}-${s.title}`}>{`${s.title}: ${s.message}`}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {nothing ? (
          <Empty title={EMPTY_TITLE}>
            <p>{EMPTY_TEXT}</p>
          </Empty>
        ) : null}

        {ready.length > 0 ? (
          <section className="stack" aria-labelledby="h-ap-ready">
            <div>
              <h2 id="h-ap-ready" className="subhead">
                {READY_TITLE}
              </h2>
              <p className="muted small">{READY_SUB}</p>
            </div>
            <ul className="today-list">
              {ready.map((c) => (
                <ReadyRow
                  key={c.itemId}
                  brandId={brandId}
                  card={c}
                  now={now}
                  canTick={ticks.some((t) => t.itemId === c.itemId)}
                  ticked={c.itemId !== null && !off.has(c.itemId)}
                  onTick={() =>
                    setOff((was) => {
                      const next = new Set(was)
                      if (c.itemId === null) return next
                      if (next.has(c.itemId)) next.delete(c.itemId)
                      else next.add(c.itemId)
                      return next
                    })
                  }
                />
              ))}
            </ul>
            {ticks.length > 0 ? (
              <div className="today-actions">
                <button
                  className="btn primary"
                  type="button"
                  disabled={busy || chosen.length === 0}
                  onClick={() => void approveChosen()}
                >
                  {approveButton(chosen.length)}
                </button>
              </div>
            ) : null}
            {today.more > 0 ? <p className="muted small">{moreLine(today.more)}</p> : null}
          </section>
        ) : null}

        {needs.length > 0 ? (
          <section className="stack" aria-labelledby="h-ap-needs">
            <div>
              <h2 id="h-ap-needs" className="subhead">
                {NEEDS_TITLE}
              </h2>
              <p className="muted small">{NEEDS_SUB}</p>
            </div>
            <ul className="today-list">
              {needs.map((c, i) => (
                <NeedsRow key={c.itemId ?? `slot-${i}`} brandId={brandId} card={c} now={now} />
              ))}
            </ul>
          </section>
        ) : null}

        {others.length > 0 ? <OtherItems brandId={brandId} items={others} now={now} /> : null}
        {waiting.state === 'error' || failed.state === 'error' ? (
          <LoadError
            what="the other items waiting"
            error={waiting.state === 'error' ? waiting.error : failed.state === 'error' ? failed.error : null}
            onRetry={() => {
              waiting.retry()
              failed.retry()
            }}
          />
        ) : null}
        {!canApprove && others.length === 0 && waiting.state === 'ready' && failed.state === 'ready' ? (
          <Empty title={EMPTY_TITLE}>
            <p>{EMPTY_TEXT}</p>
          </Empty>
        ) : null}

        <MoneyDecisions
          brandId={brandId}
          mayDecide={mayDecideMoney}
          onChanged={async () => {
            // A yes on a picture price makes a post at once: the lists above and the menu's count show it now.
            await loaded.refresh()
            await waiting.refresh()
            await failed.refresh()
            await refreshStatus()
          }}
        />
      </div>
    </main>
  )
}
