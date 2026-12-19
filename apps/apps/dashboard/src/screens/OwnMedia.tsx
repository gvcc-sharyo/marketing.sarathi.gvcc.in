'use client'
import { useRef, useState } from 'react'
import { OWN_MEDIA_MAX_BYTES } from './item-actions'
import { OWN_APPROVED, OWN_INTRO, OWN_NEED_FILE, OWN_NEED_WORDS, OWN_TOO_LARGE } from './posting-words'

// "Use my own picture or video" on a post: one file from the device and a sentence describing it. The platform makes a
// new version with the same words, checks it again, and the approval is of the new version. For an approved post the
// approval is taken back first (the screen says so before anything is done).
export function OwnMedia(props: {
  approved: boolean
  busy: boolean
  onUse: (file: File, alt: string) => void
  onCancel: () => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [alt, setAlt] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!file) return setProblem(OWN_NEED_FILE)
    if (file.size > OWN_MEDIA_MAX_BYTES) return setProblem(OWN_TOO_LARGE)
    if (alt.trim() === '') return setProblem(OWN_NEED_WORDS)
    setProblem(null)
    props.onUse(file, alt)
  }
  return (
    <form className="panel pad stack" aria-labelledby="h-own-media" onSubmit={submit} data-testid="own-media">
      <h3 id="h-own-media" className="strong">
        Use my own picture or video
      </h3>
      <p className="muted small">{OWN_INTRO}</p>
      {props.approved ? (
        <p className="callout warn small" role="note" data-testid="own-media-approved">
          {OWN_APPROVED}
        </p>
      ) : null}
      <div className="stack">
        <label htmlFor="own-media-file" className="strong">
          The file
        </label>
        <input
          id="own-media-file"
          ref={input}
          className="input"
          type="file"
          accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </div>
      <div className="stack">
        <label htmlFor="own-media-alt" className="strong">
          Describe it in a sentence
        </label>
        <input
          id="own-media-alt"
          className="input"
          type="text"
          maxLength={300}
          value={alt}
          onChange={(event) => setAlt(event.target.value)}
        />
      </div>
      {problem ? (
        <p className="callout danger" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="row wrap">
        <button className="btn primary onb-touch" type="submit" disabled={props.busy}>
          {props.busy ? 'Adding…' : 'Use this file'}
        </button>
        <button className="btn onb-touch" type="button" disabled={props.busy} onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
