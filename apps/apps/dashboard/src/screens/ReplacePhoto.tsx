'use client'
import { useState } from 'react'
import { api } from '../api/client'
import { photosReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'

// "Replace the photo" on a post that waits: the brand's photos as pictures to choose from. Only the photo changes;
// the words stay as they are. The platform makes a new version and checks it again.
export function ReplacePhoto(props: {
  brandId: string
  // The photo the post uses now (it is marked and not offered again).
  currentPhotoId: string | null
  busy: boolean
  onChoose: (photoId: string) => void
  onCancel: () => void
}) {
  const { brandId } = props
  const loaded = useLoad(() => api(photosReply, 'GET', `/brands/${brandId}/photos`), brandId)
  const [picked, setPicked] = useState<string | null>(null)
  const active =
    loaded.data?.photos.filter((photo) => photo.status === 'active' && photo.kind === 'photo') ?? []
  return (
    <section className="panel pad stack" aria-labelledby="h-replace-photo">
      <h3 id="h-replace-photo" className="strong">
        Replace the photo
      </h3>
      <p className="muted small">
        Choose one of your photos. The words stay as they are, and the post is checked again before you can
        approve it.
      </p>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="the photos" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' && active.length === 0 ? (
        <div className="callout">Your library has no photos yet. Add one on the Photos screen first.</div>
      ) : null}
      {active.length > 0 ? (
        <ul className="photo-pick" role="radiogroup" aria-label="Your photos">
          {active.map((photo) => {
            const current = photo.id === props.currentPhotoId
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
                    alt={photo.alt || photo.subject}
                  />
                  <span className="block small">{photo.subject}</span>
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
          disabled={props.busy || picked === null}
          onClick={() => picked && props.onChoose(picked)}
        >
          Use this photo
        </button>
        <button className="btn onb-touch" type="button" disabled={props.busy} onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </section>
  )
}
