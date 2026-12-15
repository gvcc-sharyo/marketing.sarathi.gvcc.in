'use client'
import { useRef, useState } from 'react'
import type { PostedValues, Version } from './item-actions'
import { provenanceOf } from './PostReview'
import { channelLabel, postCopyText, postingSteps, postLinkOf } from './post-ready'
import {
  channelOfTitle,
  istInputToIso,
  istInputValue,
  LINK_HINT,
  LINK_PROBLEM,
  OWN_VIDEO_NOTE,
  pictureSize,
  postedLine,
  READY_INTRO,
  READY_TITLE,
  TIME_PROBLEM,
} from './posting-words'

// The hand-off of an approved post (docs/plans/2026-12-13-manual-posting.md): the picture to download, the whole text
// in one copy, the link when there is one, three plain steps, and "I posted it". Nothing is sent to any platform.

function CopyButton(props: { text: string; label: string; done: string; primary?: boolean }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.text)
    } catch {
      // No clipboard permission: select the text in a hidden field and use the old way.
      const field = document.createElement('textarea')
      field.value = props.text
      field.setAttribute('readonly', '')
      field.style.position = 'fixed'
      field.style.opacity = '0'
      document.body.appendChild(field)
      field.select()
      document.execCommand('copy')
      field.remove()
    }
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2500)
  }
  return (
    <>
      <button className={props.primary ? 'btn primary' : 'btn'} type="button" onClick={() => void copy()}>
        {copied ? props.done : props.label}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? props.done : ''}
      </span>
    </>
  )
}

function MarkForm(props: {
  busy: boolean
  problem: string | null
  onSave: (values: PostedValues) => void
  onCancel: () => void
}) {
  const [when, setWhen] = useState(() => istInputValue(Date.now()))
  const [link, setLink] = useState('')
  const [local, setLocal] = useState<string | null>(null)
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const at = istInputToIso(when)
    if (at === null) return setLocal(TIME_PROBLEM)
    const address = link.trim()
    if (address !== '' && !/^https:\/\/[^\s]+$/.test(address)) return setLocal(LINK_PROBLEM)
    setLocal(null)
    props.onSave({ postedAt: at, link: address })
  }
  const problem = local ?? props.problem
  return (
    <form className="stack ready-form" onSubmit={submit} aria-label="Mark this post as posted">
      <div className="stack">
        <label htmlFor="posted-when" className="strong">
          When did you post it? (India time)
        </label>
        <input
          id="posted-when"
          className="input"
          type="datetime-local"
          value={when}
          onChange={(event) => setWhen(event.target.value)}
          required
        />
      </div>
      <div className="stack">
        <label htmlFor="posted-link" className="strong">
          Link to the post (if you have it)
        </label>
        <input
          id="posted-link"
          className="input"
          type="url"
          inputMode="url"
          placeholder="https://"
          value={link}
          onChange={(event) => setLink(event.target.value)}
        />
      </div>
      {problem ? (
        <p className="callout danger" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="row">
        <button className="btn primary" type="submit" disabled={props.busy}>
          Save: I posted it
        </button>
        <button className="btn" type="button" disabled={props.busy} onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export function ReadyToPost(props: {
  brandId: string
  itemId: string
  version: Version
  // The person may approve, so may say it was posted; others read the hand-off only.
  canMark: boolean
  busy: boolean
  problem: string | null
  onMark: (values: PostedValues) => void
  onUnmark: () => void
}) {
  const { version } = props
  const [marking, setMarking] = useState(false)
  const channel = channelOfTitle(version.payload.title)
  const name = channelLabel(channel)
  const text = postCopyText(version.payload)
  const link = postLinkOf(version.payload)
  const picture = `/api/v1/brands/${props.brandId}/content/${props.itemId}/versions/${version.id}`
  const video = provenanceOf(version)?.visual?.video === true

  if (version.state === 'published' && version.manualPost) {
    const live = version.manualPost.link
    return (
      <section className="panel ready" aria-labelledby="h-posted" data-testid="posted">
        <div className="ph">
          <h2 id="h-posted">Posted</h2>
          <span className="tag ok sp">Done</span>
        </div>
        <div className="pb stack">
          <p>{postedLine(version.manualPost.postedAt)}</p>
          {live ? (
            <p>
              <a href={live} target="_blank" rel="noopener noreferrer">
                Open the post
              </a>
            </p>
          ) : null}
          {props.problem ? (
            <p className="callout danger" role="alert">
              {props.problem}
            </p>
          ) : null}
          {props.canMark ? (
            <div>
              <button className="btn sm" type="button" disabled={props.busy} onClick={props.onUnmark}>
                Not posted after all
              </button>
            </div>
          ) : null}
        </div>
      </section>
    )
  }

  return (
    <section className="panel ready" aria-labelledby="h-ready" data-testid="ready-to-post">
      <div className="ph">
        <h2 id="h-ready">{READY_TITLE}</h2>
        <span className="tag ok sp">Approved</span>
      </div>
      <div className="pb stack">
        <p className="muted small">{READY_INTRO}</p>
        <div className="ready-grid">
          <div className="ready-pic">
            {video ? (
              <>
                <video
                  controls
                  playsInline
                  preload="metadata"
                  src={`${picture}/post-video`}
                  aria-label={version.payload.title ?? 'The post video'}
                />
                <a className="btn primary" href={`${picture}/post-video?download=1`} download>
                  Download the video
                </a>
                <span className="muted small">{OWN_VIDEO_NOTE}</span>
              </>
            ) : (
              <>
                <img src={`${picture}/picture`} alt={version.payload.title ?? 'The post picture'} />
                <a className="btn primary" href={`${picture}/post-picture`} download>
                  Download the picture
                </a>
                <span className="muted small">{pictureSize(provenanceOf(version)?.visual?.aspect)}</span>
              </>
            )}
          </div>
          <div className="stack">
            <label htmlFor="ready-text" className="strong">
              The caption, with its call to action and hashtags
            </label>
            <textarea id="ready-text" className="input ready-text" readOnly value={text} rows={8} />
            <div className="row">
              <CopyButton text={text} label="Copy the caption" done="Caption copied" primary />
              {link ? <CopyButton text={link} label="Copy the link" done="Link copied" /> : null}
            </div>
            {link ? (
              <p className="muted small">
                <code>{link}</code>
                <span className="block">{LINK_HINT}</span>
              </p>
            ) : null}
            <ol className="ready-steps">
              {postingSteps(channel, video).map((step) => (
                <li key={step}>{step}</li>
              ))}
              <li>{`Then come back here and press "I posted it" (${name}).`}</li>
            </ol>
          </div>
        </div>
        {props.canMark ? (
          marking ? (
            <MarkForm
              busy={props.busy}
              problem={props.problem}
              onSave={props.onMark}
              onCancel={() => setMarking(false)}
            />
          ) : (
            <div className="ready-mark">
              <button
                className="btn primary"
                type="button"
                disabled={props.busy}
                onClick={() => setMarking(true)}
              >
                I posted it
              </button>
              {props.problem ? (
                <p className="callout danger" role="alert">
                  {props.problem}
                </p>
              ) : null}
            </div>
          )
        ) : null}
      </div>
    </section>
  )
}
