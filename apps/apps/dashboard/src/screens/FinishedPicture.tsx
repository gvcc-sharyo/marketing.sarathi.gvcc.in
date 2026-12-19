'use client'
import { useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import { photosReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { FINISHED_MAX_BYTES, FINISHED_TOO_LARGE, FINISHED_WORDS, uploadFinished } from './finished-upload'

// "Use a finished picture" on a post that waits: a picture made elsewhere (for example in Canva) with its words
// already in it. The platform draws nothing over it. The owner chooses one from the library or adds one from the
// device here; the platform makes a new version, checks it again, and the approval is of the new version.
export function FinishedPicture(props: {
  brandId: string
  // The finished picture the post uses now (marked, and not offered again).
  currentId: string | null
  busy: boolean
  onChoose: (photoId: string) => void
  onCancel: () => void
}) {
  const { brandId } = props
  const loaded = useLoad(() => api(photosReply, 'GET', `/brands/${brandId}/photos`), brandId)
  const [picked, setPicked] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [alt, setAlt] = useState('')
  const [post, setPost] = useState('')
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const active =
    loaded.data?.photos.filter((photo) => photo.status === 'active' && photo.kind === 'finished') ?? []

  const addAndUse = async () => {
    if (!file) return setProblem('Choose a picture from your device first.')
    if (file.size > FINISHED_MAX_BYTES) return setProblem(FINISHED_TOO_LARGE)
    if (alt.trim() === '') return setProblem(FINISHED_WORDS)
    setAdding(true)
    setProblem(null)
    try {
      const made = await uploadFinished(brandId, file, alt, post)
      props.onChoose(made.photo.id)
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.message
          ? error.message
          : 'The picture could not be added. Try again in a moment.',
      )
    } finally {
      setAdding(false)
    }
  }

  return (
    <section className="panel pad stack" aria-labelledby="h-finished-picture">
      <h3 id="h-finished-picture" className="strong">
        Use a finished picture
      </h3>
      <p className="muted small">
        A picture you made elsewhere, such as in Canva, with its words already in it. It is used exactly as it
        is: nothing is drawn over it. The post is checked again before you can approve it, and the platform
        cannot read the words in the picture, so check them yourself.
      </p>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="the pictures" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' && active.length === 0 ? (
        <div className="callout">
          Your library has no finished pictures yet. Add one from your device below.
        </div>
      ) : null}
      {active.length > 0 ? (
        <ul className="photo-pick" role="radiogroup" aria-label="Your finished pictures">
          {active.map((photo) => {
            const current = photo.id === props.currentId
            return (
              <li key={photo.id}>
                <button
                  type="button"
                  className={picked === photo.id ? 'btn primary' : 'btn'}
                  role="radio"
                  aria-checked={picked === photo.id}
                  disabled={props.busy || current}
                  data-photo={photo.id}
                  onClick={() => setPicked(photo.id)}
                >
                  <img
                    src={`/api/v1/brands/${brandId}/photos/${photo.id}/file`}
                    alt={photo.alt || photo.title}
                  />
                  <span className="block small">{photo.alt}</span>
                  {current ? <span className="block muted tiny">In use now</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
      <div className="row wrap">
        <button
          className="btn primary onb-touch"
          type="button"
          disabled={props.busy || adding || picked === null}
          onClick={() => picked && props.onChoose(picked)}
        >
          Use this picture
        </button>
        <button className="btn onb-touch" type="button" disabled={props.busy} onClick={props.onCancel}>
          Cancel
        </button>
      </div>

      <form
        className="stack"
        noValidate
        aria-label="Add a finished picture from this device"
        onSubmit={(event) => {
          event.preventDefault()
          void addAndUse()
        }}
      >
        <h4 className="strong">Or add one from this device</h4>
        <div className="field">
          <label htmlFor="finished-pick-file">Finished picture (JPEG, PNG or WebP, up to 3 MB)</label>
          <input
            id="finished-pick-file"
            ref={input}
            className="input onb-touch"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null)
              setProblem(null)
            }}
          />
          <span className="hint">For Instagram, 1080 by 1350 fills the whole picture.</span>
        </div>
        <div className="field">
          <label htmlFor="finished-pick-alt">Describe the picture in a few words</label>
          <input
            id="finished-pick-alt"
            className="input onb-touch"
            autoComplete="off"
            maxLength={300}
            value={alt}
            onChange={(event) => setAlt(event.target.value)}
          />
          <span className="hint">For people who cannot see it. Say what its words say.</span>
        </div>
        <div className="field">
          <label htmlFor="finished-pick-post">Which post is it for? (optional)</label>
          <input
            id="finished-pick-post"
            className="input onb-touch"
            autoComplete="off"
            maxLength={120}
            value={post}
            onChange={(event) => setPost(event.target.value)}
          />
        </div>
        {problem ? (
          <p className="errtext" role="alert">
            {problem}
          </p>
        ) : null}
        <div>
          <button className="btn onb-touch" type="submit" disabled={props.busy || adding}>
            Add and use this picture
          </button>
        </div>
      </form>
    </section>
  )
}
