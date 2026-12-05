'use client'
import { useState } from 'react'
import { svgDataUrl } from './PostPreview'
import { postEditValues, type Payload, type PostEditValues } from './item-actions'

const CAPTION_MAX = 2200
const TAG_MAX = 40
const TAGS_MAX = 8
const CTA_MAX = 120

// What is wrong with the edit, in plain words, or null. The core checks the same limits again.
export function postEditProblems(values: PostEditValues): Partial<Record<keyof PostEditValues, string>> {
  const out: Partial<Record<keyof PostEditValues, string>> = {}
  if (values.caption.trim() === '') out.caption = 'Write the caption first.'
  else if (values.caption.trim().length > CAPTION_MAX)
    out.caption = `Keep the caption under ${CAPTION_MAX} characters.`
  const tags = values.hashtags
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
  if (tags.length > TAGS_MAX) out.hashtags = `Use at most ${TAGS_MAX} hashtags.`
  else if (tags.some((t) => t.length > TAG_MAX))
    out.hashtags = `Keep each hashtag under ${TAG_MAX} characters.`
  if (values.callToAction.trim() === '') out.callToAction = 'Say what the reader should do next.'
  else if (values.callToAction.trim().length > CTA_MAX)
    out.callToAction = `Keep it under ${CTA_MAX} characters.`
  return out
}

// The person's own edit of a post: the words only. The picture, its headline and the facts stay as they are, so
// they are shown and not offered. The new version is checked again by the platform before it can be approved.
export function PostEditForm(props: {
  payload: Payload
  svg: string | null
  busy: boolean
  onSave: (values: PostEditValues) => void
  onCancel: () => void
}) {
  const [values, setValues] = useState<PostEditValues>(() => postEditValues(props.payload))
  const [shown, setShown] = useState(false)
  const problems = postEditProblems(values)
  const set = (key: keyof PostEditValues) => (event: { target: { value: string } }) =>
    setValues((now) => ({ ...now, [key]: event.target.value }))
  const error = (key: keyof PostEditValues) => (shown ? problems[key] : undefined)
  return (
    <form
      className="panel pad stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        setShown(true)
        if (Object.keys(problems).length === 0) props.onSave(values)
      }}
    >
      <h3 className="strong">Edit the words</h3>
      <p className="muted small">Your changes are checked again before you can approve.</p>
      {props.svg ? (
        <div className="post-edit-pic">
          <img
            className="today-pic"
            src={svgDataUrl(props.svg)}
            alt="The post picture, which stays as it is"
          />
          <span className="muted small">
            The picture stays as it is. Ask for changes if it needs to change.
          </span>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="post-caption">Caption</label>
        <textarea
          id="post-caption"
          className={error('caption') ? 'input err' : 'input'}
          rows={6}
          value={values.caption}
          aria-invalid={error('caption') ? true : undefined}
          onChange={set('caption')}
        />
        {error('caption') ? <p className="errtext">{error('caption')}</p> : null}
      </div>
      <div className="field">
        <label htmlFor="post-hashtags">Hashtags</label>
        <span className="hint">One per line.</span>
        <textarea
          id="post-hashtags"
          className={error('hashtags') ? 'input err' : 'input'}
          rows={3}
          value={values.hashtags}
          aria-invalid={error('hashtags') ? true : undefined}
          onChange={set('hashtags')}
        />
        {error('hashtags') ? <p className="errtext">{error('hashtags')}</p> : null}
      </div>
      <div className="field">
        <label htmlFor="post-cta">What the reader should do</label>
        <input
          id="post-cta"
          className={error('callToAction') ? 'input err' : 'input'}
          value={values.callToAction}
          aria-invalid={error('callToAction') ? true : undefined}
          onChange={set('callToAction')}
        />
        {error('callToAction') ? <p className="errtext">{error('callToAction')}</p> : null}
      </div>
      <div className="row">
        <button className="btn primary" type="submit" disabled={props.busy}>
          Save and check again
        </button>
        <button className="btn" type="button" onClick={props.onCancel} disabled={props.busy}>
          Cancel
        </button>
      </div>
    </form>
  )
}
