'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { EditForm } from './EditForm'
import { formatTime, stateLabel, words } from './format'
import { PostBody, PostFacts, provenanceOf, versionAddress } from './PostReview'
import { PostEditForm } from './PostEditForm'
import { FinishedPicture } from './FinishedPicture'
import { ReplacePhoto } from './ReplacePhoto'
import {
  BRIEF_KIND,
  BRIEF_OWNER_ONLY,
  POST_KIND,
  editValues,
  keywordsOf,
  TEXT_MAX,
  type ContentItem,
  type EditValues,
  type PostEditValues,
  type Version,
} from './item-actions'

// The version the item points at now; an item that has none yet shows its latest.
export function shownVersion(item: ContentItem): Version | null {
  return item.versions.find((v) => v.id === item.currentVersionId) ?? item.versions.at(-1) ?? null
}

// What the screen shows of a version's hash: the first 12 characters of the digest, without the scheme
// prefix. Approve sends the full hash of that same version.
export function hashPrefix(hash: string): string {
  return hash.replace(/^sha256:/, '').slice(0, 12)
}

const CHECK_NAMES: Record<string, string> = {
  placeholder_length: 'Length check',
  facts_current: 'The facts it uses are still current',
  forbidden_list: "Nothing on the brand's never-say list",
  one_call_to_action: 'One clear call to action',
  format_complete: 'Caption, picture and call to action are all there',
  // The Creative Director's scores, from 1 to 5.
  brand_voice: 'How closely it sounds like the brand',
  clarity: 'How clear it is',
  originality: 'How original it is',
  fit_for_platform: 'How well it suits the channel',
  call_to_action: 'How good the call to action is',
  visual_quality: 'How good the picture is',
}

// The lowest score that counts as good enough (PASS_MARK in the core).
const GOOD_SCORE = 3

function checkFigures(detail: unknown): string[] {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return []
  return Object.entries(detail as Record<string, unknown>)
    .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .map(([key, value]) => `${words(key.replace(/([A-Z])/g, ' $1').toLowerCase())}: ${String(value)}`)
}

function stateTone(state: string): string {
  if (state === 'check_failed' || state === 'rejected') return 'danger'
  if (state === 'awaiting_approval') return 'warn'
  if (state === 'approved' || state === 'published') return 'ok'
  return ''
}

function author(version: Version): string {
  if (version.createdBy.kind === 'agent') return 'made by an agent'
  if (version.createdBy.kind === 'user') return 'edited by a person'
  return `made by the ${version.createdBy.kind === 'n8n' ? 'workflow runner' : 'platform'}`
}

function Checks({ version }: { version: Version }) {
  const failed = version.checks.some((c) => c.passed === false)
  return (
    <div className="panel">
      <div className="ph">
        <h3>Checks</h3>
        {version.checks.length > 0 ? (
          <span className={`tag sp ${failed ? 'danger' : 'ok'}`}>
            {failed ? 'Checks failed' : 'All passed'}
          </span>
        ) : null}
      </div>
      <div className="pb">
        {version.checks.length === 0 ? (
          <p className="muted small">No check has run on this version yet.</p>
        ) : (
          version.checks.map((check, i) => {
            // A score row has a number, not a pass or a fail.
            const score = check.kind === 'score' && typeof check.score === 'number' ? check.score : null
            const scored = score !== null
            const good = score !== null && score >= GOOD_SCORE
            return (
              <div className="chk" key={`${check.name}-${i}`}>
                <span
                  className={`ic ${scored ? (good ? 'ok' : 'bad') : check.passed === null ? 'na' : check.passed ? 'ok' : 'bad'}`}
                >
                  {score !== null ? score : check.passed === null ? '–' : check.passed ? '✓' : '✗'}
                </span>
                <span>
                  {CHECK_NAMES[check.name] ?? words(check.name)}
                  {checkFigures(check.detail).map((line) => (
                    <span className="block muted small" key={line}>
                      {line}
                    </span>
                  ))}
                </span>
                <span
                  className={`tag plain ${scored ? (good ? 'ok' : 'warn') : check.passed === false ? 'danger' : check.passed ? 'ok' : ''}`}
                >
                  {scored
                    ? `${score} out of 5`
                    : check.passed === null
                      ? 'Not applicable'
                      : check.passed
                        ? 'Pass'
                        : 'Fail'}
                </span>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

function History({ item }: { item: ContentItem }) {
  const newest = [...item.versions].reverse()
  return (
    <div className="panel">
      <div className="ph">
        <h3>Version history</h3>
      </div>
      <ul className="list">
        {newest.map((v) => (
          <li key={v.id}>
            <div>
              <b>{`Version ${v.number}`}</b>
              <div className="muted small">
                {`${stateLabel(v.state)} · ${author(v)} · ${formatTime(v.createdAt)}`}
              </div>
            </div>
            <code className="sp small">{hashPrefix(v.hash)}</code>
          </li>
        ))}
      </ul>
    </div>
  )
}

// The plain reasons the checks of a version gave for failing: the core's own sentence, else the check's name.
function failedReasons(version: Version): string[] {
  return version.checks
    .filter((c) => c.kind === 'blocking' && c.passed === false)
    .map((c) => {
      const detail = c.detail
      const reason =
        detail && typeof detail === 'object' && !Array.isArray(detail)
          ? (detail as Record<string, unknown>)['reason']
          : null
      return typeof reason === 'string' && reason ? reason : (CHECK_NAMES[c.name] ?? words(c.name))
    })
}

type Mode = 'none' | 'reject' | 'comment' | 'changes' | 'edit' | 'photo' | 'finished'

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

// Every body block of a strategy brief, in order: headings, paragraphs, quotes and lists.
function BriefBody({ body }: { body: NonNullable<Version['payload']['body']> }) {
  return (
    <>
      {body.map((block, i) => {
        const text = typeof block['text'] === 'string' ? block['text'] : ''
        if (block.type === 'heading')
          // The brief's sections are level 2 and its audience and theme names level 3; the page's own
          // headings take h1 and h2, so 1 and 2 are h3 and 3 (or an unknown level) is h4.
          return block['level'] === 1 || block['level'] === 2 ? (
            <h3 key={i}>{text}</h3>
          ) : (
            <h4 key={i}>{text}</h4>
          )
        if (block.type === 'paragraph') return <p key={i}>{text}</p>
        if (block.type === 'quote') return <blockquote key={i}>{text}</blockquote>
        if (block.type === 'list') {
          const items = strings(block['items']).map((entry, j) => <li key={`${j}-${entry}`}>{entry}</li>)
          return block['ordered'] === true ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>
        }
        return null
      })}
    </>
  )
}

// The item as it will appear, its checks and history, and the four decisions (app-flow 5.6). Approve applies to
// exactly the version on screen and is offered only while that version awaits approval.
export function ItemReview(props: {
  brandId: string
  item: ContentItem
  canDecide: boolean
  busy: boolean
  // The approval itself is on its way: the Approve button says so.
  approving?: boolean
  notice: string | null
  error: string | null
  onApprove: (shown: Version) => void
  onReject: (shown: Version, reason: string) => void
  onComment: (shown: Version, text: string) => void
  onAskChanges: (shown: Version, text: string) => void
  onEdit: (shown: Version, values: EditValues) => void
  // A post's own edit: the words only; the platform checks the new version again.
  onEditPost: (shown: Version, values: PostEditValues) => void
  // Takes back an approval of a post while nothing has been sent.
  onUndo: (shown: Version) => void
  // Puts another photo of the library on a post that waits; when left out the control is not offered.
  onReplacePhoto?: (shown: Version, photoId: string) => void
  // Uses a finished picture of the library exactly as it is; when left out the control is not offered.
  onUseFinished?: (shown: Version, photoId: string) => void
}) {
  const { brandId, item, canDecide, busy } = props
  const [mode, setMode] = useState<Mode>('none')
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const [changes, setChanges] = useState('')
  // After a decision the result is at the top of a long page while the person pressed a button at the bottom:
  // bring it into view and put the focus on it, so the screen never looks as if it had not answered.
  const said = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (props.notice === null && props.error === null) return
    said.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    said.current?.focus({ preventScroll: true })
  }, [props.notice, props.error])
  // A form opened from the action bar sits further down the page than the bar's button: when a mode opens, its panel
  // is brought into the middle of the view and its first field takes the focus, so the press always visibly answers.
  const panels = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (mode === 'none') return
    const panel = panels.current
    if (!panel) return
    // A tall form (the edit form on a phone) starts at the top of the view so its first field is the first thing seen.
    const tall = panel.offsetHeight > window.innerHeight * 0.6
    panel.scrollIntoView?.({ block: tall ? 'start' : 'center', behavior: 'smooth' })
    panel.querySelector<HTMLElement>('textarea, input, select, button:not([disabled])')?.focus({
      preventScroll: true,
    })
  }, [mode])
  const shown = shownVersion(item)
  if (!shown) {
    return <p className="muted">This item has no version yet.</p>
  }
  const payload = shown.payload
  const isBrief = item.kind === BRIEF_KIND
  const isPost = item.kind === POST_KIND
  const keywords = keywordsOf(payload)
  const awaiting = shown.state === 'awaiting_approval'
  // A post can be edited while it waits or failed its checks; after that it is decided, sent or replaced.
  const editable = shown.state === 'awaiting_approval' || shown.state === 'check_failed'
  const failedPost = isPost && shown.state === 'check_failed'
  const approvedPost = isPost && shown.state === 'approved'
  const toggle = (next: Mode) => setMode((now) => (now === next ? 'none' : next))
  // Once the shown version is no longer waiting, the bar says what became of it instead of "You are deciding on...".
  const decided: string | null =
    shown.state === 'approved'
      ? isBrief
        ? 'Approved. Nothing is published in this phase.'
        : 'Approved. Nothing is published in this phase. You can take this back until it is sent.'
      : shown.state === 'rejected'
        ? 'Rejected. The reason is kept with the decision.'
        : shown.state === 'superseded'
          ? 'Replaced by a newer version. This screen shows the latest one.'
          : shown.state === 'awaiting_approval' || shown.state === 'check_failed'
            ? null
            : stateLabel(shown.state)
  const approveButton = (
    <button
      className={isPost ? (awaiting ? 'btn primary' : 'btn') : 'btn ok'}
      type="button"
      disabled={busy || !awaiting}
      onClick={() => props.onApprove(shown)}
    >
      {props.approving ? 'Approving…' : 'Approve'}
    </button>
  )
  const changesButton = (
    <button
      className={isPost ? 'btn sm' : 'btn'}
      type="button"
      disabled={busy || !awaiting}
      onClick={() => toggle('changes')}
    >
      Ask for changes
    </button>
  )
  const editButton = (
    <button
      className={failedPost ? 'btn primary' : isPost ? 'btn sm' : 'btn'}
      type="button"
      disabled={busy}
      onClick={() => toggle('edit')}
    >
      Edit
    </button>
  )
  const photoButton = props.onReplacePhoto ? (
    <button className="btn sm" type="button" disabled={busy} onClick={() => toggle('photo')}>
      Replace the photo
    </button>
  ) : null
  const finishedButton = props.onUseFinished ? (
    <button className="btn sm" type="button" disabled={busy} onClick={() => toggle('finished')}>
      Use a finished picture
    </button>
  ) : null
  const rejectButton = (
    <button
      className={isPost ? 'btn sm danger-quiet' : 'btn danger'}
      type="button"
      disabled={busy || !awaiting}
      onClick={() => toggle('reject')}
    >
      Reject
    </button>
  )
  const commentButton = (
    <button
      className={isPost ? 'btn sm' : 'btn'}
      type="button"
      disabled={busy}
      onClick={() => toggle('comment')}
    >
      Comment
    </button>
  )
  const undoButton = (
    <button
      className={isPost ? 'btn sm' : 'btn'}
      type="button"
      disabled={busy}
      onClick={() => props.onUndo(shown)}
    >
      Undo approval
    </button>
  )
  return (
    <>
      <div className="crumbs">
        <Link href={`/b/${brandId}/inbox`}>Approval inbox</Link> / {words(item.kind)}
      </div>
      <div className="page-head">
        <div>
          <h1>{payload.title ?? 'Untitled item'}</h1>
          <p>{`${words(item.kind)} · version ${shown.number} of ${item.versions.length} · ${author(shown)}`}</p>
        </div>
        <div className="actions">
          <span className={`tag ${stateTone(shown.state)}`}>{stateLabel(shown.state)}</span>
        </div>
      </div>
      {props.notice ? (
        <div className="callout warn mb-4" role="status" tabIndex={-1} ref={said}>
          {props.notice}
        </div>
      ) : null}
      {props.error ? (
        <div className="callout danger mb-4" role="alert" tabIndex={-1} ref={said}>
          {props.error}
        </div>
      ) : null}

      {failedPost ? (
        <div className="callout danger mb-4" role="status">
          <b>This post did not pass its checks.</b>
          <ul className="today-skipped">
            {failedReasons(shown).map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          {canDecide ? <span className="block">Edit it to fix this, and it is checked again.</span> : null}
        </div>
      ) : null}

      <div className="split wide-r">
        <div className="stack-l">
          <section aria-labelledby="h-preview">
            <h2 id="h-preview" className="subhead">
              As it will appear
            </h2>
            {isPost ? (
              <PostBody version={shown} brandId={brandId} itemId={item.id} />
            ) : (
              <article className="panel pad preview">
                {payload.title ? <h3 className="preview-title">{payload.title}</h3> : null}
                {/* A brief's one-line positioning statement: part of what the owner approves, so always shown. */}
                {isBrief && payload.summary ? <p className="strong">{payload.summary}</p> : null}
                {isBrief ? <BriefBody body={payload.body ?? []} /> : null}
                {!isBrief && payload.summary ? <p>{payload.summary}</p> : null}
                {!isBrief && keywords.length > 0 ? (
                  <>
                    <p className="muted small mt-4">Keywords</p>
                    <ul className="keywords">
                      {keywords.map((keyword, i) => (
                        <li key={`${i}-${keyword}`}>{keyword}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </article>
            )}
          </section>

          <div ref={panels} className="stack-l mode-panels">
            {canDecide && mode === 'reject' ? (
              <form
                className="panel pad stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  props.onReject(shown, reason)
                }}
              >
                <label htmlFor="reject-reason" className="strong">
                  Why is it rejected?
                </label>
                <textarea
                  id="reject-reason"
                  className="input"
                  required
                  maxLength={TEXT_MAX}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
                {reason.trim() === '' ? (
                  <span className="hint muted small">Write why, then press Reject.</span>
                ) : null}
                <div className="row">
                  <button className="btn danger" type="submit" disabled={busy || reason.trim() === ''}>
                    {`Reject version ${shown.number}`}
                  </button>
                  <button className="btn" type="button" onClick={() => setMode('none')}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}

            {canDecide && mode === 'comment' ? (
              <form
                className="panel pad stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  props.onComment(shown, comment)
                }}
              >
                <label htmlFor="comment-text" className="strong">
                  Comment
                </label>
                <span className="hint muted small">Kept with this version in the audit log.</span>
                <textarea
                  id="comment-text"
                  className="input"
                  required
                  maxLength={TEXT_MAX}
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                />
                {comment.trim() === '' ? (
                  <span className="hint muted small">Write your comment, then press Save comment.</span>
                ) : null}
                <div className="row">
                  <button className="btn primary" type="submit" disabled={busy || comment.trim() === ''}>
                    Save comment
                  </button>
                  <button className="btn" type="button" onClick={() => setMode('none')}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}

            {canDecide && mode === 'changes' ? (
              <form
                className="panel pad stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  props.onAskChanges(shown, changes)
                }}
              >
                <label htmlFor="changes-text" className="strong">
                  What should change?
                </label>
                <span className="hint muted small">
                  {isBrief
                    ? 'The strategist writes a new version from your comment.'
                    : 'Kept with this version in the audit log.'}
                </span>
                <textarea
                  id="changes-text"
                  className="input"
                  required
                  maxLength={TEXT_MAX}
                  value={changes}
                  onChange={(event) => setChanges(event.target.value)}
                />
                {changes.trim() === '' ? (
                  <span className="hint muted small">
                    Write what should change, then press Send the comment.
                  </span>
                ) : null}
                <div className="row">
                  <button className="btn primary" type="submit" disabled={busy || changes.trim() === ''}>
                    Send the comment
                  </button>
                  <button className="btn" type="button" onClick={() => setMode('none')}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}

            {canDecide && isPost && editable && mode === 'edit' ? (
              <PostEditForm
                payload={payload}
                src={
                  provenanceOf(shown)?.picture
                    ? `${versionAddress(brandId, item.id, shown.id)}/picture`
                    : null
                }
                busy={busy}
                onSave={(values) => props.onEditPost(shown, values)}
                onCancel={() => setMode('none')}
              />
            ) : null}

            {canDecide && isPost && editable && mode === 'photo' && props.onReplacePhoto ? (
              <ReplacePhoto
                brandId={brandId}
                currentPhotoId={provenanceOf(shown)?.visual?.photoId ?? null}
                busy={busy}
                onChoose={(photoId) => props.onReplacePhoto?.(shown, photoId)}
                onCancel={() => setMode('none')}
              />
            ) : null}

            {canDecide && isPost && editable && mode === 'finished' && props.onUseFinished ? (
              <FinishedPicture
                brandId={brandId}
                currentId={provenanceOf(shown)?.visual?.finishedId ?? null}
                busy={busy}
                onChoose={(photoId) => props.onUseFinished?.(shown, photoId)}
                onCancel={() => setMode('none')}
              />
            ) : null}

            {canDecide && !isBrief && !isPost && mode === 'edit' ? (
              <EditForm
                initial={editValues(payload)}
                busy={busy}
                onSave={(values) => props.onEdit(shown, values)}
                onCancel={() => setMode('none')}
              />
            ) : null}
          </div>
        </div>

        <div className="stack-l">
          <Checks version={shown} />
          {isPost ? <PostFacts version={shown} /> : null}
          <History item={item} />
        </div>
      </div>

      {canDecide ? (
        <div className={isPost ? 'actionbar post-actions' : 'actionbar'}>
          <span className="muted small">
            {isPost ? (
              approvedPost ? (
                'Approved. You can take this back until it is sent.'
              ) : decided !== null ? (
                decided
              ) : failedPost ? (
                'It cannot be approved until its checks pass. Edit it to make a new version.'
              ) : (
                `You are deciding on version ${shown.number}. If a newer version appears, this screen reloads and nothing is approved.`
              )
            ) : decided !== null ? (
              decided
            ) : (
              <>
                You are deciding on version {shown.number}, fingerprint{' '}
                <code className="strong">{hashPrefix(shown.hash)}</code>. If a newer version appears, this
                screen reloads and nothing is approved.
                {shown.state === 'check_failed'
                  ? ' Its checks failed, so it cannot be approved; edit it to make a new version.'
                  : null}
              </>
            )}
          </span>
          <span className="sp row">
            {isPost ? (
              <>
                {approveButton}
                {changesButton}
                {editable ? editButton : null}
                {editable ? photoButton : null}
                {editable ? finishedButton : null}
                {rejectButton}
                {commentButton}
                {approvedPost ? undoButton : null}
              </>
            ) : (
              <>
                {isBrief ? null : editButton}
                {commentButton}
                {changesButton}
                {rejectButton}
                {approveButton}
              </>
            )}
          </span>
        </div>
      ) : isBrief ? (
        <p className="callout" role="status">
          {BRIEF_OWNER_ONLY}
        </p>
      ) : null}
    </>
  )
}
