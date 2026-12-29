'use client'
import { useEffect, useState } from 'react'
import type { z } from 'zod'
import Link from 'next/link'
import { api } from '../api/client'
import {
  estimateMadeReply,
  ideaReply,
  ideaSavedReply,
  ideaStartedReply,
  ideasReply,
  type IdeaItem,
  type IdeaResult,
} from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import {
  BRIEF_LABEL,
  CHANGE_MARK,
  CHECKED_LINE,
  EDIT_BUTTON,
  MAKE_BUTTON,
  MAKE_SUB,
  MAKE_TITLE,
  estimateLine,
  MADE_ALREADY,
  makeAnotherButton,
  makeProblem,
  priceWord,
  EXAMPLES,
  FROM_AGENTS_EMPTY,
  HOW_STEPS,
  INTRO,
  KIND_WORD,
  KINDS,
  LENGTHS,
  NOT_ON,
  PLACES,
  VIEWER_NOTE,
  WORKING,
  askProblem,
  needsQuestionnaire,
  sayWord,
  shapeLine,
  stateWord,
  usageLine,
  when,
  type Kind,
} from './ideas-words'

const POLL_MS = 4000

interface Prefill {
  n: number
  kind: Kind
  brief: string
  place: string
  seconds: number
}
const FIRST: Prefill = { n: 0, kind: 'video_script', brief: '', place: 'instagram_reel', seconds: 30 }

function AskForm({
  brandId,
  usage,
  prefill,
  onStarted,
}: {
  brandId: string
  usage: { used: number; limit: number }
  prefill: Prefill
  onStarted: (id: string) => void
}) {
  const [kind, setKind] = useState<Kind>(prefill.kind)
  const [brief, setBrief] = useState(prefill.brief)
  const [place, setPlace] = useState(prefill.place)
  const [seconds, setSeconds] = useState(prefill.seconds)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [toQuestionnaire, setToQuestionnaire] = useState(false)
  const places = PLACES[kind]
  const choose = (next: Kind) => {
    setKind(next)
    setPlace(PLACES[next][0]?.value ?? '')
    setProblem(null)
  }
  const submit = async () => {
    setToQuestionnaire(false)
    if (brief.trim().length < 3) {
      setProblem('Say what it is for, in a few words.')
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const started = await api(ideaStartedReply, 'POST', `/brands/${brandId}/ideas`, {
        kind,
        brief: brief.trim(),
        place: places.length > 0 ? place : null,
        seconds: kind === 'video_script' ? seconds : null,
      })
      setBrief('')
      onStarted(started.ideaId)
    } catch (error) {
      setProblem(askProblem(error))
      setToQuestionnaire(needsQuestionnaire(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="panel pad stack"
      aria-labelledby="h-ask"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <h2 id="h-ask" className="head-18">
        Ask for ideas or a script
      </h2>
      <div className="seg" role="group" aria-label="What to write">
        {KINDS.map((k) => (
          <button key={k.key} type="button" aria-pressed={kind === k.key} onClick={() => choose(k.key)}>
            {k.label}
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor="idea-brief">{BRIEF_LABEL[kind]}</label>
        <textarea
          id="idea-brief"
          className="input"
          maxLength={500}
          value={brief}
          onChange={(event) => setBrief(event.target.value)}
        />
        <div className="row wrap">
          {EXAMPLES[kind].map((example) => (
            <button key={example} type="button" className="btn sm" onClick={() => setBrief(example)}>
              {example}
            </button>
          ))}
        </div>
      </div>
      <div className="row wrap">
        {places.length > 0 ? (
          <div className="field">
            <label htmlFor="idea-place">Where it will go</label>
            <select
              id="idea-place"
              className="input"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            >
              {places.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {kind === 'video_script' ? (
          <div className="field">
            <label htmlFor="idea-length">Length</label>
            <select
              id="idea-length"
              className="input"
              value={seconds}
              onChange={(e) => setSeconds(Number(e.target.value))}
            >
              {LENGTHS.map((n) => (
                <option key={n} value={n}>
                  {n} seconds
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
      {problem ? (
        <div className="callout warn" role="alert">
          {problem}
          {toQuestionnaire ? (
            <div className="mt-2">
              <Link className="btn sm" href={`/b/${brandId}/order/questionnaire`}>
                Open the questionnaire
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="row-gap">
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Sending…' : 'Research and write'}
        </button>
        <span className="muted small">{usageLine(usage.used, usage.limit)}</span>
      </div>
    </form>
  )
}

function Found({ result }: { result: IdeaResult }) {
  return (
    <div className="stack">
      <h3 className="head-17">What the research found</h3>
      <ul className="plain stack">
        {result.found.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p>
        <b>So the angle is:</b> {result.angle}
      </p>
      {result.sources.length > 0 ? (
        <details>
          <summary className="small muted">{`Pages it read (${result.sources.length})`}</summary>
          <ul className="plain small">
            {result.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title || s.url}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}

function Hashtags({ tags }: { tags: string[] }) {
  return tags.length > 0 ? <p className="muted small">{tags.join(' ')}</p> : null
}

function Written({ result }: { result: IdeaResult }) {
  switch (result.kind) {
    case 'ideas':
      return (
        <ol className="stack">
          {result.ideas.map((idea) => (
            <li key={idea.title}>
              <b>{idea.title}</b>
              <div className="muted small">{idea.why}</div>
            </li>
          ))}
        </ol>
      )
    case 'video_script':
      return (
        <div className="stack">
          <div className="scroll-x">
            <table className="t">
              <thead>
                <tr>
                  <th>Scene</th>
                  <th>Time</th>
                  <th>What you see</th>
                  <th>What is said or shown</th>
                </tr>
              </thead>
              <tbody>
                {result.scenes.map((scene, i) => (
                  <tr key={scene.from}>
                    <td>{i + 1}</td>
                    <td>{`${scene.from} to ${scene.to} s`}</td>
                    <td>{scene.see}</td>
                    <td>{sayWord(scene.say)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <b>Caption</b>
            <p>{result.caption}</p>
            <Hashtags tags={result.hashtags} />
          </div>
        </div>
      )
    case 'picture_post':
      return (
        <div className="stack">
          <p>
            <b>The picture:</b> {result.picture}
          </p>
          <p>
            <b>Headline on the picture:</b> {result.headline}
          </p>
          <div>
            <b>Caption</b>
            <p>{result.caption}</p>
            <Hashtags tags={result.hashtags} />
          </div>
        </div>
      )
    case 'ad_words':
      return (
        <div className="stack">
          <div>
            <b>Headlines</b>
            <ul className="plain">
              {result.headlines.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </div>
          <div>
            <b>Ad texts</b>
            <ul className="plain stack">
              {result.texts.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        </div>
      )
  }
}

function titleOf(result: IdeaResult | null, item: IdeaItem): string {
  if (result && (result.kind === 'video_script' || result.kind === 'picture_post')) return result.title
  return `${KIND_WORD[item.kind]}: ${item.request}`
}

type IdeaFull = z.infer<typeof ideaReply>

const isBeingMade = (e: IdeaFull['estimate']): boolean =>
  e?.state === 'approved' && e.method === 'photo' && e.makeError === null

// "How to make it": each way a ready script can be made, with its price. "Make it" puts the price in Approvals; the
// money is charged only when something is made.
function HowToMake({
  brandId,
  item,
  canAsk,
  onMade,
}: {
  brandId: string
  item: IdeaFull
  canAsk: boolean
  onMade: () => Promise<void>
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const waiting = item.estimate?.state === 'waiting'
  // A picture already made for this idea with this tool: asking again is a new, separate purchase, said so.
  const alreadyMade = (method: string) => item.estimate?.state === 'made' && item.estimate.method === method
  const beingMade = isBeingMade(item.estimate)
  const make = async (method: 'ai_video' | 'canva' | 'photo') => {
    setBusy(method)
    setProblem(null)
    try {
      await api(estimateMadeReply, 'POST', `/brands/${brandId}/ideas/${item.id}/make`, { method })
      await onMade()
    } catch (error) {
      setProblem(makeProblem(error))
    } finally {
      setBusy(null)
    }
  }
  return (
    <section className="stack" aria-labelledby="h-make">
      <div>
        <h3 id="h-make" className="head-17">
          {MAKE_TITLE}
        </h3>
        <p className="muted small">{MAKE_SUB}</p>
      </div>
      {problem ? (
        <div className="callout warn" role="alert">
          {problem}
        </div>
      ) : null}
      {item.estimate ? (
        <div className="callout" role="status">
          {estimateLine(
            item.estimate.state,
            Number(BigInt(item.estimate.amountInrMicros) / 1_000_000n),
            item.estimate.makeError,
            item.estimate.postState,
            item.estimate.method,
          )}{' '}
          {item.estimate.state === 'waiting' ? (
            <Link href={`/b/${brandId}/inbox`}>Open Approvals</Link>
          ) : item.estimate.state === 'made' && item.estimate.contentItemId ? (
            <Link href={`/b/${brandId}/inbox/${item.estimate.contentItemId}`}>Open the post</Link>
          ) : item.estimate.state === 'approved' && item.estimate.makeError !== null ? (
            <Link href={`/b/${brandId}/inbox`}>Try again in Approvals</Link>
          ) : null}
        </div>
      ) : null}
      <ul className="stack">
        {item.make.map((option) => (
          <li key={option.method} className="panel pad">
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 260px' }}>
                <b>{option.title}</b>
                <div className="small sub">{option.text}</div>
              </div>
              <div className="small sub">{priceWord(option.priceInr)}</div>
              {option.method !== 'film' && alreadyMade(option.method) ? (
                <>
                  <span className="small sub">{MADE_ALREADY}</span>
                  {item.estimate?.contentItemId ? (
                    <Link href={`/b/${brandId}/inbox/${item.estimate.contentItemId}`}>Open the post</Link>
                  ) : null}
                  {canAsk ? (
                    <button
                      className="btn sm"
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void make(option.method as 'ai_video' | 'canva' | 'photo')}
                    >
                      {busy === option.method ? 'Sending…' : makeAnotherButton(option.priceInr)}
                    </button>
                  ) : null}
                </>
              ) : option.method !== 'film' && canAsk ? (
                <button
                  className="btn"
                  type="button"
                  disabled={busy !== null || waiting || (beingMade && option.method === 'photo')}
                  onClick={() => void make(option.method as 'ai_video' | 'canva' | 'photo')}
                >
                  {busy === option.method ? 'Sending…' : MAKE_BUTTON}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Result({
  brandId,
  ideaId,
  canAsk,
  onChanged,
  onAnother,
  onEdit,
}: {
  brandId: string
  ideaId: string
  canAsk: boolean
  onChanged: () => void
  onAnother: (item: IdeaItem) => void
  onEdit: (item: IdeaItem) => void
}) {
  const loaded = useLoad(() => api(ideaReply, 'GET', `/brands/${brandId}/ideas/${ideaId}`), `idea-${ideaId}`)
  const working = loaded.state === 'ready' && loaded.data.state === 'working'
  const { refresh } = loaded
  const photoComing = loaded.state === 'ready' && isBeingMade(loaded.data.estimate)
  useEffect(() => {
    if (!photoComing) return
    const timer = setInterval(() => void refresh().catch(() => undefined), POLL_MS)
    return () => clearInterval(timer)
  }, [photoComing, refresh])
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => void refresh().then(onChanged, () => undefined), POLL_MS)
    return () => clearInterval(timer)
  }, [working, refresh, onChanged])
  const [saving, setSaving] = useState(false)
  if (loaded.state === 'loading') return <p className="muted">Loading…</p>
  if (loaded.state === 'error')
    return <LoadError what="this script" error={loaded.error} onRetry={loaded.retry} />
  const item = loaded.data
  const toggleSaved = async () => {
    setSaving(true)
    try {
      await api(ideaSavedReply, 'PUT', `/brands/${brandId}/ideas/${ideaId}/saved`, { saved: !item.saved })
      await refresh()
      onChanged()
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="panel pad stack" aria-labelledby="h-result">
      <div>
        <h2 id="h-result" className="head-18">
          {titleOf(item.result, item)}
        </h2>
        <p className="muted small">
          {`Asked ${when(item.createdAt)}. ${[KIND_WORD[item.kind], shapeLine(item)].filter(Boolean).join(', ')}.`}
        </p>
        <p className="small">{`“${item.request}”`}</p>
      </div>
      {item.state === 'working' ? (
        <div className="callout" role="status">
          {WORKING}
        </div>
      ) : null}
      {item.state === 'failed' ? (
        <div className="callout warn" role="alert">
          {item.failure ?? 'This could not be written.'} It did not count against your requests.
        </div>
      ) : null}
      {item.result ? (
        <>
          <Found result={item.result} />
          <div className="stack">
            <h3 className="head-17">What was written</h3>
            <Written result={item.result} />
          </div>
          <p className="muted small">{CHECKED_LINE}</p>
          {item.make.length > 0 ? (
            <HowToMake
              brandId={brandId}
              item={item}
              canAsk={canAsk}
              onMade={async () => {
                await refresh()
              }}
            />
          ) : null}
        </>
      ) : null}
      {canAsk ? (
        <div className="row-gap">
          {item.state === 'ready' && item.make.length > 0 ? (
            <button className="btn" type="button" onClick={() => onEdit(item)}>
              {EDIT_BUTTON}
            </button>
          ) : null}
          <button className="btn" type="button" onClick={() => onAnother(item)}>
            Write another version
          </button>
          {item.state === 'ready' ? (
            <button className="btn" type="button" disabled={saving} onClick={() => void toggleSaved()}>
              {item.saved ? 'Saved: take it off the list' : 'Save for later'}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function Earlier({
  items,
  openId,
  onOpen,
}: {
  items: IdeaItem[]
  openId: string | null
  onOpen: (id: string) => void
}) {
  if (items.length === 0)
    return (
      <Empty title="Nothing asked yet">
        <p>What you ask for, and what is written, is kept here.</p>
      </Empty>
    )
  return (
    <div className="panel">
      <div className="scroll-x">
        <table className="t stack-sm">
          <thead>
            <tr>
              <th>What</th>
              <th>Kind</th>
              <th>When</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{item.request}</td>
                <td data-label="Kind">{KIND_WORD[item.kind]}</td>
                <td data-label="When">{when(item.createdAt)}</td>
                <td data-label="State">
                  <span
                    className={`tag ${item.state === 'failed' ? 'danger' : item.state === 'working' ? 'warn' : 'ok'}`}
                  >
                    {stateWord(item)}
                  </span>
                </td>
                <td>
                  <button
                    className="btn sm"
                    type="button"
                    aria-pressed={openId === item.id}
                    aria-label={`Read: ${item.request}`}
                    onClick={() => onOpen(item.id)}
                  >
                    Read
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// Ideas and scripts (docs/mockups/c-ideas.html): ask the trend agent for ideas, a video script, a picture post or ad
// words. It researches the web, writes what was asked and makes nothing; a person reads it first.
export function IdeasAndScripts({
  brandId,
  canAsk,
  initialId = null,
}: {
  brandId: string
  canAsk: boolean
  initialId?: string | null
}) {
  const loaded = useLoad(() => api(ideasReply, 'GET', `/brands/${brandId}/ideas`), `ideas-${brandId}`)
  const [openId, setOpenId] = useState<string | null>(initialId)
  const [prefill, setPrefill] = useState<Prefill>(FIRST)
  const { refresh } = loaded
  const anyWorking = loaded.state === 'ready' && loaded.data.items.some((i) => i.state === 'working')
  useEffect(() => {
    if (!anyWorking) return
    const timer = setInterval(() => void refresh().catch(() => undefined), POLL_MS)
    return () => clearInterval(timer)
  }, [anyWorking, refresh])
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="ideas and scripts" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  if (loaded.state === 'loading') {
    return (
      <main id="content" className="page">
        <p className="sub">Loading…</p>
      </main>
    )
  }
  const data = loaded.data
  const mine = data.items.filter((i) => i.source === 'customer')
  const fromAgents = data.items.filter((i) => i.source === 'weekly')
  const another = (item: IdeaItem) => {
    setPrefill({
      n: prefill.n + 1,
      kind: item.kind,
      brief: item.request,
      place: item.place ?? PLACES[item.kind][0]?.value ?? '',
      seconds: item.seconds ?? 30,
    })
    document.getElementById('h-ask')?.scrollIntoView?.({ block: 'center' })
  }
  // "Edit the script": ask again with the same words and a place to say what should change. The new version goes
  // through the same checks as any other.
  const edit = (item: IdeaItem) => {
    setPrefill({
      n: prefill.n + 1,
      kind: item.kind,
      brief: `${item.request.slice(0, 480 - CHANGE_MARK.length)} ${CHANGE_MARK}`,
      place: item.place ?? PLACES[item.kind][0]?.value ?? '',
      seconds: item.seconds ?? 30,
    })
    document.getElementById('h-ask')?.scrollIntoView?.({ block: 'center' })
  }
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Ideas and scripts</h1>
          <p>{INTRO}</p>
        </div>
      </div>
      <div className="stack-l top-gap-l">
        {!canAsk ? <div className="callout">{VIEWER_NOTE}</div> : null}
        {canAsk && !data.available ? <div className="callout">{NOT_ON}</div> : null}
        {canAsk && data.available ? (
          <AskForm
            key={prefill.n}
            brandId={brandId}
            usage={data.usage}
            prefill={prefill}
            onStarted={(id) => {
              setOpenId(id)
              void refresh().catch(() => undefined)
            }}
          />
        ) : null}
        {openId ? (
          <Result
            key={openId}
            brandId={brandId}
            ideaId={openId}
            canAsk={canAsk && data.available}
            onChanged={() => void refresh().catch(() => undefined)}
            onAnother={another}
            onEdit={edit}
          />
        ) : null}
        <section className="panel pad" aria-labelledby="how">
          <h2 id="how" className="head-18">
            How it works
          </h2>
          <ol className="stack top-gap-l">
            {HOW_STEPS.map(([title, text], i) => (
              <li key={title} className="row top-aligned">
                <span className="tag info plain num-tag">{i + 1}</span>
                <div>
                  <b>{title}</b>
                  <div className="small sub">{text}</div>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <section className="stack" aria-labelledby="h-agents">
          <h2 id="h-agents" className="head-18">
            Scripts from your agents
          </h2>
          {fromAgents.length === 0 ? (
            <p className="muted">{FROM_AGENTS_EMPTY}</p>
          ) : (
            <Earlier items={fromAgents} openId={openId} onOpen={setOpenId} />
          )}
        </section>
        <section className="stack" aria-labelledby="h-earlier">
          <h2 id="h-earlier" className="head-18">
            Saved and earlier
          </h2>
          <Earlier items={mine} openId={openId} onOpen={setOpenId} />
        </section>
      </div>
    </main>
  )
}
