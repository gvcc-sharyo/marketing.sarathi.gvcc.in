'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { z } from 'zod'
import { api, apiBytes } from '../api/client'
import { roleIn } from '../api/session'
import {
  contentFileReply,
  contentFilesReply,
  estimatesReply,
  okReply,
  type EstimateRow,
} from '../api/schemas'
import { formatRupees } from './customer-words'
import { OPEN_POST } from './money-words'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import {
  AI_EMPTY_TEXT,
  AI_EMPTY_TITLE,
  CHECKED,
  DROP_TITLE,
  ESTIMATES_EMPTY_TEXT,
  ESTIMATES_EMPTY_TITLE,
  FOOTNOTE,
  INTRO,
  MAX_STAGED,
  NO_FILES_CHOSEN,
  RIGHTS,
  RIGHTS_NEEDED,
  SHRINKING,
  SHRINK_FAILED,
  TAB_AI,
  TAB_ESTIMATES,
  TAB_UPLOADS,
  TITLE,
  TOO_MANY,
  TYPES_LINE,
  UPLOADS_EMPTY_TEXT,
  UPLOADS_EMPTY_TITLE,
  VIDEO_BADGE,
  VIEWER_NOTE,
  WILL_SHRINK,
  addButton,
  addProblem,
  addedLine,
  fileProblem,
  kindOfFile,
  megabytes,
  needsShrink,
  removeProblem,
  removedLine,
  shownLine,
  usedLine,
} from './content-library-words'
import { shrinkPicture } from './picture-shrink'

type ContentFile = z.infer<typeof contentFilesReply>['files'][number]
type Limits = z.infer<typeof contentFilesReply>['limits']
type Tab = 'uploads' | 'ai' | 'estimates'

class ShrinkFailed extends Error {}
const SHOWN_FIRST = 12
const KIND_WORD = { picture: 'Picture', video: 'Video', other: 'File' } as const
const fileAddress = (brandId: string, file: ContentFile) =>
  `/api/v1/brands/${brandId}/content-files/${file.id}/file`

// A file chosen on the device, waiting to be added: checked before anything is sent.
interface Staged {
  key: string
  file: File
  problem: string | null
  state: 'ready' | 'adding' | 'added' | 'failed'
  message: string | null
  // A picture over the platform's size, to be made smaller when it is added.
  shrink: boolean
}
const keyOf = (file: File) => `${file.name}:${file.size}:${file.lastModified}`

function Card(props: {
  brandId: string
  file: ContentFile
  canRemove: boolean
  confirming: boolean
  busy: boolean
  onAsk: () => void
  onKeep: () => void
  onRemove: () => void
}) {
  const { file } = props
  const address = fileAddress(props.brandId, file)
  return (
    <li className="cf-card">
      <a
        className="cf-media"
        href={address}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open ${file.title}`}
      >
        {file.kind === 'video' ? (
          <>
            {/* The first frame is the picture of a video; the file is not played until it is opened. */}
            <video
              src={`${address}#t=0.1`}
              preload="metadata"
              muted
              playsInline
              tabIndex={-1}
              aria-hidden="true"
            />
            <span className="cf-badge">{VIDEO_BADGE}</span>
          </>
        ) : (
          <img src={address} alt="" loading="lazy" />
        )}
      </a>
      <div className="cf-body">
        <b className="cf-name">{file.title}</b>
        <span className="muted small">{usedLine(file.usedIn)}</span>
        <span className="tag ok">{CHECKED}</span>
        {props.canRemove ? (
          props.confirming ? (
            <div className="callout warn" role="group" aria-label={`Remove ${file.title}?`}>
              <p className="small">Remove this file? Posts already made keep it.</p>
              <div className="cal-actions">
                <button
                  className="btn danger sm"
                  type="button"
                  disabled={props.busy}
                  onClick={props.onRemove}
                >
                  Yes, remove it
                </button>
                <button className="btn sm" type="button" disabled={props.busy} onClick={props.onKeep}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button
              className="btn ghost sm"
              type="button"
              disabled={props.busy}
              aria-label={`Remove ${file.title}`}
              onClick={props.onAsk}
            >
              Remove
            </button>
          )
        ) : null}
      </div>
    </li>
  )
}

// The place to add files: a drop area with a button you can see, the files you chose with anything wrong named before
// anything is sent, one tick that you may use them, and the button that adds them one by one.
function AddFiles(props: { brandId: string; limits: Limits; onAdded: () => Promise<void> }) {
  const [staged, setStaged] = useState<Staged[]>([])
  const [rights, setRights] = useState(false)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const choose = (list: FileList | File[] | null) => {
    const files = Array.from(list ?? [])
    if (files.length === 0) return
    setDone(null)
    setNote(null)
    setStaged((held) => {
      const known = new Set(held.map((s) => s.key))
      const fresh = files
        .filter((f) => !known.has(keyOf(f)))
        .map<Staged>((file) => ({
          key: keyOf(file),
          file,
          problem: fileProblem(file, props.limits),
          state: 'ready',
          message: null,
          shrink: needsShrink(file, props.limits),
        }))
      const room = Math.max(0, MAX_STAGED - held.length)
      if (fresh.length > room) setNote(TOO_MANY)
      return [...held, ...fresh.slice(0, room)]
    })
  }

  const ready = staged.filter((s) => s.problem === null && s.state !== 'added')
  const add = async () => {
    if (ready.length === 0) return setNote(NO_FILES_CHOSEN)
    if (!rights) return setNote(RIGHTS_NEEDED)
    setNote(null)
    setDone(null)
    setBusy(true)
    let added = 0
    for (const item of ready) {
      setStaged((held) =>
        held.map((s) => (s.key === item.key ? { ...s, state: 'adding', message: null } : s)),
      )
      try {
        let sending = item.file
        if (item.shrink) {
          setStaged((held) => held.map((s) => (s.key === item.key ? { ...s, message: SHRINKING } : s)))
          const smaller = await shrinkPicture(item.file, props.limits.pictureMaxBytes)
          if (smaller === null) throw new ShrinkFailed()
          sending = smaller
        }
        await apiBytes(contentFileReply, `/brands/${props.brandId}/content-files`, sending, {
          'x-file-name': encodeURIComponent(sending.name.slice(0, 100)),
          'x-rights-confirmed': 'yes',
        })
        added += 1
        setStaged((held) => held.map((s) => (s.key === item.key ? { ...s, state: 'added' } : s)))
      } catch (error) {
        setStaged((held) =>
          held.map((s) =>
            s.key === item.key
              ? {
                  ...s,
                  state: 'failed',
                  message: error instanceof ShrinkFailed ? SHRINK_FAILED : addProblem(error),
                }
              : s,
          ),
        )
      }
    }
    setBusy(false)
    if (added > 0) {
      setDone(addedLine(added))
      // What was added is in the list now; only what needs attention stays here.
      setStaged((held) => held.filter((s) => s.state !== 'added'))
      await props.onAdded()
    }
  }

  return (
    <section className="panel pad mb-4" aria-label="Add files">
      <div
        className={`cf-drop${over ? ' over' : ''}`}
        data-testid="drop-area"
        onDragOver={(event) => {
          event.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setOver(false)
          choose(event.dataTransfer.files)
        }}
      >
        <b>{DROP_TITLE}</b>
        <span className="muted small">{TYPES_LINE}</span>
        <button className="btn primary" type="button" disabled={busy} onClick={() => input.current?.click()}>
          Choose files
        </button>
        <input
          ref={input}
          className="cf-input"
          type="file"
          multiple
          tabIndex={-1}
          aria-label="Choose files"
          accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,.jpg,.jpeg,.png,.webp,.mp4,.mov,.webm"
          onChange={(event) => {
            choose(event.target.files)
            event.target.value = ''
          }}
        />
      </div>
      {staged.length > 0 ? (
        <ul className="cf-staged" aria-label="Files to add">
          {staged.map((item) => (
            <li key={item.key} className={item.problem || item.state === 'failed' ? 'bad' : ''}>
              <span className="cf-staged-name">
                <b>{item.file.name}</b>
                <span className="muted small">
                  {` · ${KIND_WORD[kindOfFile(item.file) ?? 'other']} · ${megabytes(item.file.size)}`}
                </span>
              </span>
              <span className="small" role={item.problem || item.state === 'failed' ? 'alert' : undefined}>
                {item.problem ??
                  item.message ??
                  (item.state === 'adding' ? 'Adding…' : item.shrink ? WILL_SHRINK : 'Ready to add')}
              </span>
              {item.state !== 'adding' ? (
                <button
                  className="btn ghost sm"
                  type="button"
                  aria-label={`Leave out ${item.file.name}`}
                  disabled={busy}
                  onClick={() => setStaged((held) => held.filter((s) => s.key !== item.key))}
                >
                  Leave out
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {staged.length > 0 ? (
        <div className="cf-confirm">
          <label className="check-row">
            <input
              type="checkbox"
              checked={rights}
              disabled={busy}
              onChange={(event) => {
                setRights(event.target.checked)
                setNote(null)
              }}
            />
            <span>{RIGHTS}</span>
          </label>
          <button
            className="btn primary"
            type="button"
            disabled={busy || ready.length === 0}
            onClick={() => void add()}
          >
            {ready.length === 0 ? 'Add files' : addButton(ready.length)}
          </button>
        </div>
      ) : null}
      {note ? (
        <p className="small warntext" role="alert">
          {note}
        </p>
      ) : null}
      {done ? (
        <p className="small" role="status">
          {done}
        </p>
      ) : null}
    </section>
  )
}

// The brand's own files, and what the AI tools made for it. "Made with AI" lists what was made, with its picture and
// the post it is in; "Estimates" lists the prices: what each is, what it costs and where it stands. An approved one is
// charged when it is made.
function MadeTable({ brandId, items }: { brandId: string; items: EstimateRow[] }) {
  return (
    <div className="panel">
      <div className="scroll-x">
        <table className="t">
          <thead>
            <tr>
              <th>Picture</th>
              <th>What</th>
              <th className="num">Price</th>
              <th>Made</th>
              <th>Post</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e) => (
              <tr key={e.id}>
                <td>
                  {e.contentItemId && e.contentVersionId ? (
                    <img
                      src={`/api/v1/brands/${brandId}/content/${e.contentItemId}/versions/${e.contentVersionId}/picture`}
                      alt={e.title}
                      loading="lazy"
                      width={72}
                      height={72}
                      style={{ objectFit: 'cover', borderRadius: 6 }}
                    />
                  ) : null}
                </td>
                <td>
                  <b>{e.title}</b>
                  <div className="small sub">{e.detail}</div>
                </td>
                <td className="num">{formatRupees(e.amountInrMicros)}</td>
                <td>
                  {e.madeAt
                    ? new Date(e.madeAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
                    : null}
                </td>
                <td>
                  {e.contentItemId ? (
                    <Link href={`/b/${brandId}/inbox/${e.contentItemId}`}>{OPEN_POST}</Link>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function EstimateTable({ brandId, items }: { brandId: string; items: EstimateRow[] }) {
  return (
    <div className="panel">
      <div className="scroll-x">
        <table className="t">
          <thead>
            <tr>
              <th>What</th>
              <th className="num">Price</th>
              <th>Where it stands</th>
              <th>Asked</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e) => (
              <tr key={e.id}>
                <td>
                  <b>{e.title}</b>
                  <div className="small sub">{e.detail}</div>
                </td>
                <td className="num">{formatRupees(e.amountInrMicros)}</td>
                <td>
                  {e.state === 'waiting' ? (
                    <Link href={`/b/${brandId}/inbox`}>Waiting for your yes</Link>
                  ) : e.state === 'approved' ? (
                    e.makeError === null ? (
                      'Approved, to be made'
                    ) : (
                      <>
                        {`Not made yet: ${e.makeError} `}
                        <Link href={`/b/${brandId}/inbox`}>Try again in Approvals</Link>
                      </>
                    )
                  ) : (
                    'Not now'
                  )}
                </td>
                <td>
                  {new Date(e.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function ContentScreen({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const role = roleIn(session, brandId)
  const canAdd = role === 'owner' || role === 'brand_admin'
  const loaded = useLoad(() => api(contentFilesReply, 'GET', `/brands/${brandId}/content-files`), brandId)
  // The prices put to the customer for making things: shown to a person who may see money.
  const estimates = useLoad(
    async () =>
      role === 'owner' || role === 'brand_admin'
        ? api(estimatesReply, 'GET', `/brands/${brandId}/estimates`).catch(() => null)
        : null,
    `estimates-${brandId}-${role}`,
  )
  const madeList =
    estimates.state === 'ready' && estimates.data
      ? estimates.data.items.filter((e) => e.state === 'made')
      : []
  const priceList =
    estimates.state === 'ready' && estimates.data
      ? estimates.data.items.filter((e) => e.state !== 'made')
      : []
  // Reached from Connect accounts while setting up: there is a next step to go on to.
  const [inSetup, setInSetup] = useState(false)
  useEffect(() => setInSetup(new URLSearchParams(window.location.search).get('setup') === '1'), [])
  const [tab, setTab] = useState<Tab>('uploads')
  const [showAll, setShowAll] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const remove = async (file: ContentFile) => {
    setBusy(true)
    setProblem(null)
    setDone(null)
    try {
      await api(okReply, 'POST', `/brands/${brandId}/content-files/${file.id}/remove`, {})
      setDone(removedLine(file.title))
    } catch (error) {
      setProblem(removeProblem(error))
    } finally {
      setConfirming(null)
      setBusy(false)
      await loaded.refresh()
    }
  }

  const tabs: Array<{ id: Tab; label: string; count: number | null }> = [
    { id: 'uploads', label: TAB_UPLOADS, count: loaded.state === 'ready' ? loaded.data.files.length : null },
    { id: 'ai', label: TAB_AI, count: madeList.length },
    { id: 'estimates', label: TAB_ESTIMATES, count: priceList.filter((e) => e.state === 'waiting').length },
  ]

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>{TITLE}</h1>
          <p>{INTRO}</p>
        </div>
        {inSetup ? (
          <div className="actions">
            <Link className="btn primary" href={`/b/${brandId}/order/starting`}>
              Continue
            </Link>
          </div>
        ) : null}
      </div>
      <div className="tablist" role="tablist" aria-label="Kinds of content">
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`tab-${t.id}`}
            className="tab"
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="content-panel"
            onClick={() => setTab(t.id)}
          >
            {t.count === null ? t.label : `${t.label} (${t.count})`}
          </button>
        ))}
      </div>
      <div id="content-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'ai' ? (
          madeList.length === 0 ? (
            <Empty title={AI_EMPTY_TITLE}>{AI_EMPTY_TEXT}</Empty>
          ) : (
            <MadeTable brandId={brandId} items={madeList} />
          )
        ) : null}
        {tab === 'estimates' ? (
          priceList.length === 0 ? (
            <Empty title={ESTIMATES_EMPTY_TITLE}>{ESTIMATES_EMPTY_TEXT}</Empty>
          ) : (
            <EstimateTable brandId={brandId} items={priceList} />
          )
        ) : null}
        {tab === 'uploads' ? (
          <>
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
              <LoadError what="your files" error={loaded.error} onRetry={loaded.retry} />
            ) : null}
            {loaded.state === 'ready' ? (
              <>
                {canAdd ? (
                  <AddFiles brandId={brandId} limits={loaded.data.limits} onAdded={loaded.refresh} />
                ) : (
                  <p className="muted small mb-4">{VIEWER_NOTE}</p>
                )}
                {loaded.data.files.length === 0 ? (
                  <Empty title={UPLOADS_EMPTY_TITLE}>{UPLOADS_EMPTY_TEXT}</Empty>
                ) : (
                  <>
                    <ul className="cf-grid" aria-label="Your uploads">
                      {(showAll ? loaded.data.files : loaded.data.files.slice(0, SHOWN_FIRST)).map((file) => (
                        <Card
                          key={file.id}
                          brandId={brandId}
                          file={file}
                          canRemove={canAdd}
                          confirming={confirming === file.id}
                          busy={busy}
                          onAsk={() => setConfirming(file.id)}
                          onKeep={() => setConfirming(null)}
                          onRemove={() => void remove(file)}
                        />
                      ))}
                    </ul>
                    <p className="muted small mt-4">
                      {shownLine(
                        showAll ? loaded.data.files.length : Math.min(SHOWN_FIRST, loaded.data.files.length),
                        loaded.data.files.length,
                      )}
                      {FOOTNOTE}
                    </p>
                    {!showAll && loaded.data.files.length > SHOWN_FIRST ? (
                      <button className="btn" type="button" onClick={() => setShowAll(true)}>
                        {`Show all ${loaded.data.files.length}`}
                      </button>
                    ) : null}
                  </>
                )}
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </main>
  )
}
