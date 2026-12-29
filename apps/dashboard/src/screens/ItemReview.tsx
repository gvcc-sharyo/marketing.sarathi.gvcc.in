'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { EditForm } from './EditForm'
import { formatTime, postStateLabel, stateLabel, words } from './format'
import { ItemCompare } from './ItemCompare'
import { madeForYou, PostBody, PostFacts, provenanceOf, versionAddress } from './PostReview'
import { PostEditForm } from './PostEditForm'
import { FinishedPicture } from './FinishedPicture'
import { ReadyToPost } from './ReadyToPost'
import { OwnMedia } from './OwnMedia'
import { OWN_BUTTON } from './posting-words'
import { ReplacePhoto } from './ReplacePhoto'
import {
  ANSWER_KIND,
  BRIEF_KIND,
  BRIEF_OWNER_ONLY,
  POST_KIND,
  POST_WRITER_WORKING,
  editValues,
  keywordsOf,
  TEXT_MAX,
  type ContentItem,
  type EditValues,
  type PostedValues,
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
  if (madeForYou(version)) return 'made for you'
  if (version.createdBy.kind === 'agent') return 'made by an agent'
  if (version.createdBy.kind === 'user') return 'edited by a person'
  return `made by the ${version.createdBy.kind === 'n8n' ? 'workflow runner' : 'platform'}`
}

function Checks({ version }: { version: Version }) {
  const failed = version.checks.some((c) => c.passed === false)
  return (
    <details className="panel fold" open={failed}>
      <summary className="ph">
        <h3>Checks</h3>
        {version.checks.length > 0 ? (
          <span className={`tag sp ${failed ? 'danger' : 'ok'}`}>
            {failed ? 'Checks failed' : 'All passed'}
          </span>
        ) : null}
      </summary>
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
    </details>
  )
}

// The version history: every version can be looked at (it is shown in place of the newest, clearly labelled) and,
// for a post, put beside another one. What the approver wrote when they asked for changes stays under its version.
function History(props: {
  item: ContentItem
  viewedId: string
  compareId: string | null
  canCompare: boolean
  onView: (id: string) => void
  onCompare: (id: string) => void
}) {
  const { item } = props
  const newest = [...item.versions].reverse()
  const latest = shownVersion(item)
  return (
    <details className="panel fold">
      <summary className="ph">
        <h3>Version history</h3>
        <span className="tag plain sp">{`${item.versions.length} ${item.versions.length === 1 ? 'version' : 'versions'}`}</span>
      </summary>
      <ul className="list history">
        {newest.map((v) => (
          <li key={v.id} className={v.id === props.viewedId ? 'hist active' : 'hist'}>
            <div className="hist-row">
              <button
                className="hist-pick"
                type="button"
                aria-pressed={v.id === props.viewedId}
                onClick={() => props.onView(v.id)}
              >
                <b>{`Version ${v.number}`}</b>
                {v.id === latest?.id ? <span className="tag plain">Newest</span> : null}
                <span className="muted small block">
                  {`${stateLabel(v.state)} · ${author(v)} · ${formatTime(v.createdAt)}`}
                </span>
              </button>
              {props.canCompare && v.id !== props.viewedId ? (
                <button
                  className="btn sm"
                  type="button"
                  aria-pressed={v.id === props.compareId}
                  aria-label={`Compare version ${v.number}`}
                  onClick={() => props.onCompare(v.id)}
                >
                  Compare
                </button>
              ) : null}
              <code className="small">{hashPrefix(v.hash)}</code>
            </div>
            {v.changeRequest ? (
              <p className="muted small hist-comment">{`Change request: "${v.changeRequest.comment}"`}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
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

const BACKGROUND_WORDS: Record<string, string> = {
  brand: "the brand's dark background",
  light: 'a light background',
  accent: "the brand's amber background",
  navy: 'a deep navy background',
}
const LAYOUT_WORDS: Record<string, string> = {
  photo_band: 'the photo big with the words on a band at the foot',
  studio: 'the headline on top with the product centred',
  split: 'the photo on the left with the words on the right',
  photo_only: 'the photo alone with a small caption strip',
}
// What a comment about the picture asked for, in plain words; null when it asked for nothing.
function asksOf(asked: { background?: string | null; layout?: string | null } | undefined): string | null {
  const parts = [
    asked?.background ? BACKGROUND_WORDS[asked.background] : undefined,
    asked?.layout ? LAYOUT_WORDS[asked.layout] : undefined,
  ].filter((part): part is string => part !== undefined)
  return parts.length === 0 ? null : parts.join(' and ')
}

type Mode = 'none' | 'reject' | 'comment' | 'changes' | 'edit' | 'photo' | 'finished' | 'own'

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
  // The owner's own picture or video for the post (an approved post has its approval taken back first); when left out
  // the control is not offered.
  onUseOwnMedia?: (shown: Version, file: File, alt: string) => void
  // "Make this post with the platform's own picture instead", for a post that kept the owner's finished picture.
  onUsePlatformPicture?: (shown: Version) => void
  // "Use this version again": the older version becomes the next one, through the same checks.
  onReuse?: (newest: Version, from: Version) => void
  // Manual posting: the owner says they posted an approved post by hand, or takes that back. When left out the
  // hand-off panel shows no button.
  onMarkPosted?: (shown: Version, values: PostedValues) => void
  onUnmarkPosted?: (shown: Version) => void
  // Why marking was refused, in plain words, shown in the hand-off panel.
  postedProblem?: string | null
  // Changes after each finished action: the open form, what was typed in it and a version being looked at are
  // closed, so a fresh state follows every answer.
  round?: number
}) {
  const { brandId, item, canDecide, busy } = props
  const [mode, setMode] = useState<Mode>('none')
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const [changes, setChanges] = useState('')
  // A version of the history looked at in place of the newest, and one put beside it (reading only).
  const [viewing, setViewing] = useState<string | null>(null)
  const [compare, setCompare] = useState<string | null>(null)
  // After a decision the result is at the top of a long page while the person pressed a button at the bottom:
  // bring it into view and put the focus on it, so the screen never looks as if it had not answered.
  const said = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (props.notice === null && props.error === null) return
    said.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    said.current?.focus({ preventScroll: true })
  }, [props.notice, props.error])
  useEffect(() => {
    setMode('none')
    setReason('')
    setComment('')
    setChanges('')
    setViewing(null)
    setCompare(null)
  }, [props.round])
  // A form opened from the action bar sits further down the page than the bar's button: when a mode opens, its panel
  // is brought into the middle of the view and its first field takes the focus, so the press always visibly answers.
  const panels = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (mode === 'none') return
    const panel = panels.current
    if (!panel) return
    const first = panel.querySelector<HTMLElement>('textarea, input, select, button:not([disabled])')
    // A tall form (the edit form on a phone, with the picture above its fields) starts at its first field, which is
    // brought near the top of the view; a short one is centred.
    const tall = panel.offsetHeight > window.innerHeight * 0.6
    const target = tall && first ? first : panel
    target.scrollIntoView?.({ block: tall ? 'start' : 'center', behavior: 'smooth' })
    first?.focus({ preventScroll: true })
  }, [mode])
  const shown = shownVersion(item)
  if (!shown) {
    return <p className="muted">This item has no version yet.</p>
  }
  const payload = shown.payload
  // What is on screen to read: the newest version, or the one picked in the history. Everything that decides or
  // changes (the bar, the forms) stays on the newest: an older version can never be approved from here.
  const viewed = (viewing === null ? undefined : item.versions.find((v) => v.id === viewing)) ?? shown
  const looking = viewed.id !== shown.id
  const beside = compare === null ? null : (item.versions.find((v) => v.id === compare) ?? null)
  const seen = viewed.payload
  const isBrief = item.kind === BRIEF_KIND
  const isPost = item.kind === POST_KIND
  const isAnswer = item.kind === ANSWER_KIND
  const keywords = keywordsOf(seen)
  const awaiting = shown.state === 'awaiting_approval'
  // A post can be edited while it waits or failed its checks; after that it is decided, sent or replaced.
  const editable = shown.state === 'awaiting_approval' || shown.state === 'check_failed'
  const failedPost = isPost && shown.state === 'check_failed'
  const approvedPost = isPost && shown.state === 'approved'
  const postedPost = isPost && shown.state === 'published'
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
  const ownButton = props.onUseOwnMedia ? (
    <button className="btn sm" type="button" disabled={busy} onClick={() => toggle('own')}>
      {OWN_BUTTON}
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
          <h1>{seen.title ?? 'Untitled item'}</h1>
          <p>{`${words(item.kind)} · version ${viewed.number} of ${item.versions.length} · ${author(viewed)}`}</p>
        </div>
        <div className="actions">
          <span className={`tag ${stateTone(viewed.state)}`}>
            {isPost ? postStateLabel(viewed.state) : stateLabel(viewed.state)}
          </span>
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

      {isPost &&
      shown.state === 'rejected' &&
      (shown.changeRequest ?? null) !== null &&
      !looking &&
      props.notice !== POST_WRITER_WORKING ? (
        <div className="callout mb-4" role="status" data-testid="writer-working">
          {POST_WRITER_WORKING}
        </div>
      ) : null}

      {looking ? (
        <div className="callout warn mb-4 old-version" role="status" data-testid="old-version">
          <b>{`Version ${viewed.number}, not the one waiting.`}</b>
          <span className="block">
            {`The newest is version ${shown.number} (${stateLabel(shown.state).toLowerCase()}). Nothing can be approved from this view.`}
          </span>
          <span className="row mt-2">
            <button
              className="btn sm"
              type="button"
              onClick={() => {
                setViewing(null)
                setCompare(null)
              }}
            >
              Back to the newest
            </button>
            {canDecide && isPost && editable && props.onReuse ? (
              <button
                className="btn sm"
                type="button"
                disabled={busy}
                onClick={() => props.onReuse?.(shown, viewed)}
              >
                Use this version again
              </button>
            ) : null}
          </span>
        </div>
      ) : null}

      {!looking && isPost && editable && provenanceOf(shown)?.visual?.finishedKept === true ? (
        <div className="callout mb-4" role="status" data-testid="finished-kept">
          <b>Your finished picture was kept.</b>
          <span className="block">
            {asksOf(provenanceOf(shown)?.visual?.asked) !== null
              ? `Your comment asked for ${asksOf(provenanceOf(shown)?.visual?.asked)}. The platform does not draw over a finished picture. To change a finished picture, upload another one with Use a finished picture, or let the platform make the picture.`
              : 'The platform does not draw over a finished picture. To change a finished picture, upload another one with Use a finished picture, or let the platform make the picture.'}
          </span>
          {canDecide && props.onUsePlatformPicture ? (
            <button
              className="btn sm mt-2"
              type="button"
              disabled={busy}
              onClick={() => props.onUsePlatformPicture?.(shown)}
            >
              Make this post with the platform&apos;s own picture instead
            </button>
          ) : null}
        </div>
      ) : null}

      {!looking && (approvedPost || postedPost) ? (
        <div className="mb-4">
          <ReadyToPost
            brandId={brandId}
            itemId={item.id}
            version={shown}
            canMark={canDecide && props.onMarkPosted !== undefined}
            busy={busy}
            problem={props.postedProblem ?? null}
            onMark={(values) => props.onMarkPosted?.(shown, values)}
            onUnmark={() => props.onUnmarkPosted?.(shown)}
          />
        </div>
      ) : null}

      <div className="split wide-r">
        <div className="stack-l">
          <section aria-labelledby="h-preview">
            <h2 id="h-preview" className="subhead">
              As it will appear
            </h2>
            {isPost && beside !== null ? (
              <ItemCompare
                brandId={brandId}
                itemId={item.id}
                left={viewed}
                right={beside}
                onClose={() => setCompare(null)}
              />
            ) : isPost ? (
              <PostBody key={viewed.id} version={viewed} brandId={brandId} itemId={item.id} />
            ) : (
              <article className="panel pad preview">
                {seen.title ? <h3 className="preview-title">{seen.title}</h3> : null}
                {/* A brief's one-line positioning statement: part of what the owner approves, so always shown. */}
                {isBrief && seen.summary ? <p className="strong">{seen.summary}</p> : null}
                {isBrief || isAnswer ? <BriefBody body={seen.body ?? []} /> : null}
                {!isBrief && !isAnswer && seen.summary ? <p>{seen.summary}</p> : null}
                {!isBrief && !isAnswer && keywords.length > 0 ? (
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

            {canDecide && isPost && (editable || approvedPost) && mode === 'own' && props.onUseOwnMedia ? (
              <OwnMedia
                approved={approvedPost}
                busy={busy}
                onUse={(file, alt) => props.onUseOwnMedia?.(shown, file, alt)}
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
          <Checks version={viewed} />
          {isPost ? <PostFacts version={viewed} /> : null}
          <History
            item={item}
            viewedId={viewed.id}
            compareId={beside?.id ?? null}
            canCompare={isPost}
            onView={(id) => {
              setViewing(id === shown.id ? null : id)
              setCompare(null)
            }}
            onCompare={(id) => setCompare((now) => (now === id ? null : id))}
          />
        </div>
      </div>

      {canDecide && looking ? (
        <div className="actionbar post-actions">
          <span className="muted small">{`You are looking at version ${viewed.number}. It is not the one waiting for a decision.`}</span>
          <span className="sp row">
            <button
              className="btn sm"
              type="button"
              onClick={() => {
                setViewing(null)
                setCompare(null)
              }}
            >
              Back to the newest
            </button>
          </span>
        </div>
      ) : canDecide ? (
        <div className={isPost ? 'actionbar post-actions' : 'actionbar'}>
          <span className="muted small">
            {isPost ? (
              approvedPost ? (
                'Approved. Post it by hand, then press "I posted it". You can take the approval back until then.'
              ) : postedPost ? (
                'Posted. To change this post, press "Not posted after all" first.'
              ) : decided !== null ? (
                decided
              ) : failedPost ? (
                'It cannot be approved until its checks pass. Edit it to make a new version.'
              ) : (
                `Approving covers this caption and picture, exactly as shown. Any change needs a new approval. You are deciding on version ${shown.number}. If a newer version appears, this screen reloads and nothing is approved.`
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
            {postedPost ? (
              commentButton
            ) : isPost ? (
              <>
                {approveButton}
                {changesButton}
                {editable ? editButton : null}
                {editable ? photoButton : null}
                {editable ? finishedButton : null}
                {editable || approvedPost ? ownButton : null}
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
