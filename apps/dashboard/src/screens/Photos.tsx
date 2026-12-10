'use client'
import { useEffect, useRef, useState } from 'react'
import type { z } from 'zod'
import { ApiError, api, apiBytes } from '../api/client'
import { roleIn } from '../api/session'
import { imageHostReply, okReply, photoImportReply, photoReply, photosReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { FINISHED_MAX_BYTES, FINISHED_TOO_LARGE, FINISHED_WORDS, uploadFinished } from './finished-upload'

// The photo library of a brand: the real photos its posts are made from (owner and brand admin). A photo comes
// from the device, or from the brand's own website, where the owner confirms each one found. Nothing is drawn by AI.

type Photo = z.infer<typeof photosReply>['photos'][number]

const MAX_BYTES = 1_572_864
const TYPES = 'image/jpeg,image/png,image/webp'
const photoAddress = (brandId: string, photo: Photo) => `/api/v1/brands/${brandId}/photos/${photo.id}/file`

const problemOf = (error: unknown, what: string): string =>
  error instanceof ApiError && error.status === 0
    ? 'The platform could not be reached. Try again.'
    : error instanceof ApiError && error.status >= 400 && error.status < 500 && error.message
      ? error.message
      : `${what} Try again in a moment.`

function Words(props: {
  idPrefix: string
  subject: string
  alt: string
  onSubject: (value: string) => void
  onAlt: (value: string) => void
  // A finished picture: no product, but the post it is for (optional) and what its words say.
  finished?: boolean
}) {
  if (props.finished)
    return (
      <>
        <div className="field">
          <label htmlFor={`${props.idPrefix}-alt`}>Describe the picture in a few words</label>
          <input
            id={`${props.idPrefix}-alt`}
            className="input onb-touch"
            autoComplete="off"
            maxLength={300}
            value={props.alt}
            onChange={(event) => props.onAlt(event.target.value)}
          />
          <span className="hint">
            For people who cannot see it. Say what its words say. For example: Diwali offer, 20 percent off a
            ceramic coating.
          </span>
        </div>
        <div className="field">
          <label htmlFor={`${props.idPrefix}-subject`}>Which post is it for? (optional)</label>
          <input
            id={`${props.idPrefix}-subject`}
            className="input onb-touch"
            autoComplete="off"
            maxLength={120}
            value={props.subject}
            onChange={(event) => props.onSubject(event.target.value)}
          />
          <span className="hint">A note for you. It does not choose where the picture is used.</span>
        </div>
      </>
    )
  return (
    <>
      <div className="field">
        <label htmlFor={`${props.idPrefix}-subject`}>What product is in the photo?</label>
        <input
          id={`${props.idPrefix}-subject`}
          className="input onb-touch"
          autoComplete="off"
          maxLength={120}
          value={props.subject}
          onChange={(event) => props.onSubject(event.target.value)}
        />
        <span className="hint">
          For example: Water Marks Remover 1L. Posts about this product use this photo.
        </span>
      </div>
      <div className="field">
        <label htmlFor={`${props.idPrefix}-alt`}>Describe the photo in a few words</label>
        <input
          id={`${props.idPrefix}-alt`}
          className="input onb-touch"
          autoComplete="off"
          maxLength={300}
          value={props.alt}
          onChange={(event) => props.onAlt(event.target.value)}
        />
        <span className="hint">
          For people who cannot see it. For example: A white bottle on a glass shelf.
        </span>
      </div>
    </>
  )
}

function Thumb({ brandId, photo }: { brandId: string; photo: Photo }) {
  return (
    <img
      className="photo-thumb"
      src={photoAddress(brandId, photo)}
      alt={photo.alt || photo.title}
      // No width or height here: the stored size is the file's, and a phone photo shows turned (EXIF orientation), so the
      // browser takes its size from the picture itself and the style crops it.
      loading="lazy"
    />
  )
}

function Upload(props: { brandId: string; onAdded: () => Promise<void>; finished?: boolean }) {
  const finished = props.finished === true
  const noun = finished ? 'picture' : 'photo'
  const [file, setFile] = useState<File | null>(null)
  const [subject, setSubject] = useState('')
  const [alt, setAlt] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const submit = async () => {
    setDone(null)
    if (!file) return setProblem(`Choose a ${noun} from your device first.`)
    if (file.size > (finished ? FINISHED_MAX_BYTES : MAX_BYTES))
      return setProblem(
        finished ? FINISHED_TOO_LARGE : 'That photo is larger than 1.5 MB. Choose a smaller one.',
      )
    if (alt.trim() === '' || (!finished && subject.trim() === ''))
      return setProblem(
        finished ? FINISHED_WORDS : 'Say which product it shows and describe it in a few words.',
      )
    setBusy(true)
    setProblem(null)
    try {
      if (finished) await uploadFinished(props.brandId, file, alt, subject)
      else
        await apiBytes(photoReply, `/brands/${props.brandId}/photos`, file, {
          'x-file-name': encodeURIComponent(file.name.slice(0, 80)),
          'x-photo-subject': encodeURIComponent(subject.trim()),
          'x-photo-alt': encodeURIComponent(alt.trim()),
        })
      setFile(null)
      setSubject('')
      setAlt('')
      if (input.current) input.current.value = ''
      setDone(`The ${noun} is in your library.`)
      await props.onAdded()
    } catch (error) {
      setProblem(problemOf(error, `The ${noun} could not be added.`))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="sec" aria-labelledby={finished ? 'h-upload-finished' : 'h-upload'}>
      <div className="sec-head">
        <h2 id={finished ? 'h-upload-finished' : 'h-upload'}>
          {finished ? 'Add a finished picture from this device' : 'Add a photo from this device'}
        </h2>
      </div>
      <form
        className="panel pad stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="field">
          <label htmlFor={finished ? 'finished-file' : 'photo-file'}>
            {finished
              ? 'Finished picture (JPEG, PNG or WebP, up to 3 MB)'
              : 'Photo (JPEG, PNG or WebP, up to 1.5 MB)'}
          </label>
          <input
            id={finished ? 'finished-file' : 'photo-file'}
            ref={input}
            className="input onb-touch"
            type="file"
            accept={TYPES}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null)
              setProblem(null)
            }}
          />
          <span className="hint">
            {finished
              ? 'Made elsewhere, for example in Canva, with its words already in it. It is used exactly as it is: nothing is drawn over it. Details such as the place it was made are removed before it is kept.'
              : 'Details such as the place a photo was taken are removed before it is kept.'}
          </span>
        </div>
        <Words
          idPrefix={finished ? 'upf' : 'up'}
          finished={finished}
          subject={subject}
          alt={alt}
          onSubject={setSubject}
          onAlt={setAlt}
        />
        {problem ? (
          <p className="errtext" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="row wrap">
          <button className="btn primary onb-touch" type="submit" disabled={busy}>
            {finished ? 'Add finished picture' : 'Add photo'}
          </button>
          {done ? (
            <span className="muted small" role="status">
              {done}
            </span>
          ) : null}
        </div>
      </form>
    </section>
  )
}

function Candidate(props: { brandId: string; photo: Photo; onChanged: () => Promise<void> }) {
  const { brandId, photo } = props
  const [subject, setSubject] = useState(photo.subject)
  const [alt, setAlt] = useState(photo.alt)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const run = async (what: 'confirm' | 'discard') => {
    if (what === 'confirm' && (subject.trim() === '' || alt.trim() === ''))
      return setProblem('Say which product it shows and describe it in a few words.')
    setBusy(true)
    setProblem(null)
    try {
      if (what === 'confirm')
        await api(photoReply, 'POST', `/brands/${brandId}/photos/${photo.id}/confirm`, {
          subject: subject.trim(),
          alt: alt.trim(),
        })
      else await api(okReply, 'POST', `/brands/${brandId}/photos/${photo.id}/discard`, {})
      await props.onChanged()
    } catch (error) {
      setProblem(problemOf(error, 'That did not work.'))
      setBusy(false)
    }
  }

  return (
    <li className="panel pad photo-card" data-photo={photo.id}>
      <Thumb brandId={brandId} photo={photo} />
      <div className="stack">
        <p className="muted small">Found on {photo.sourceHost ?? 'your website'}</p>
        <Words idPrefix={`c-${photo.id}`} subject={subject} alt={alt} onSubject={setSubject} onAlt={setAlt} />
        {problem ? (
          <p className="errtext" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="row wrap">
          <button
            className="btn primary onb-touch"
            type="button"
            disabled={busy}
            onClick={() => void run('confirm')}
          >
            Add to my library
          </button>
          <button className="btn onb-touch" type="button" disabled={busy} onClick={() => void run('discard')}>
            Not this one
          </button>
        </div>
      </div>
    </li>
  )
}

function Website(props: {
  brandId: string
  data: z.infer<typeof photosReply>
  onChanged: () => Promise<void>
}) {
  const { data, brandId } = props
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const latest = data.import
  const waiting = latest !== null && (latest.status === 'requested' || latest.status === 'working')
  const candidates = data.photos.filter((photo) => photo.status === 'candidate')

  // While the platform looks, the screen asks again every few seconds.
  const { onChanged } = props
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void onChanged(), 4000)
    return () => clearInterval(timer)
  }, [waiting, onChanged])

  const look = async () => {
    if (url.trim() === '') return setProblem('Paste the address of a page or a picture on your website.')
    setBusy(true)
    setProblem(null)
    try {
      await api(photoImportReply, 'POST', `/brands/${brandId}/photos/import`, { url: url.trim() })
      setUrl('')
      await onChanged()
    } catch (error) {
      setProblem(problemOf(error, 'The search could not be started.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="sec" aria-labelledby="h-website">
      <div className="sec-head">
        <h2 id="h-website">Add from my website</h2>
      </div>
      <form
        className="panel pad stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void look()
        }}
      >
        <div className="field">
          <label htmlFor="site-url">Address of a product page or a picture on your website</label>
          <input
            id="site-url"
            className="input onb-touch"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <span className="hint">
            Only your own website is read. For a page, the platform takes its main product pictures (up to 6).
            You decide which to keep.
          </span>
        </div>
        {problem ? (
          <p className="errtext" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="row wrap">
          <button className="btn primary onb-touch" type="submit" disabled={busy || waiting}>
            Look for photos
          </button>
          {waiting ? (
            <span className="muted small" role="status">
              Looking at {latest.url}. This takes a moment.
            </span>
          ) : latest ? (
            <span className={latest.status === 'failed' ? 'errtext small' : 'muted small'} role="status">
              {latest.message}
            </span>
          ) : null}
        </div>
      </form>
      {candidates.length > 0 ? (
        <>
          <h3 className="h3 mt-4" id="h-found">
            Found on your website: check each one
          </h3>
          <ul className="photo-list" aria-labelledby="h-found">
            {candidates.map((photo) => (
              <Candidate key={photo.id} brandId={brandId} photo={photo} onChanged={onChanged} />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  )
}

function Own(props: { brandId: string; photo: Photo; onChanged: () => Promise<void> }) {
  const { brandId, photo } = props
  const [editing, setEditing] = useState(false)
  const [retiring, setRetiring] = useState(false)
  const [subject, setSubject] = useState(photo.subject)
  const [alt, setAlt] = useState(photo.alt)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const finished = photo.kind === 'finished'
  const run = async (what: 'save' | 'retire') => {
    if (what === 'save' && (alt.trim() === '' || (!finished && subject.trim() === '')))
      return setProblem(
        finished ? FINISHED_WORDS : 'Say which product it shows and describe it in a few words.',
      )
    setBusy(true)
    setProblem(null)
    try {
      if (what === 'save')
        await api(photoReply, 'PATCH', `/brands/${brandId}/photos/${photo.id}`, {
          subject: subject.trim(),
          alt: alt.trim(),
        })
      else await api(okReply, 'POST', `/brands/${brandId}/photos/${photo.id}/retire`, {})
      setEditing(false)
      setRetiring(false)
      await props.onChanged()
    } catch (error) {
      setProblem(problemOf(error, 'That did not work.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="panel pad photo-card" data-photo={photo.id}>
      <Thumb brandId={brandId} photo={photo} />
      <div className="stack">
        {editing ? (
          <>
            <Words
              idPrefix={`e-${photo.id}`}
              finished={finished}
              subject={subject}
              alt={alt}
              onSubject={setSubject}
              onAlt={setAlt}
            />
            <div className="row wrap">
              <button
                className="btn primary onb-touch"
                type="button"
                disabled={busy}
                onClick={() => void run('save')}
              >
                Save words
              </button>
              <button
                className="btn onb-touch"
                type="button"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              <strong>{finished ? photo.alt : photo.subject}</strong>
            </p>
            {finished ? (
              photo.subject ? (
                <p className="muted small">{`For: ${photo.subject}`}</p>
              ) : null
            ) : (
              <p className="muted small">{photo.alt}</p>
            )}
            <p className="muted small">
              {photo.source === 'imported'
                ? `From ${photo.sourceHost ?? 'your website'}`
                : 'From your device'}
            </p>
            {retiring ? (
              <div className="callout warn" role="alert">
                <p>{`Posts will stop using this ${finished ? 'picture' : 'photo'}. Posts already made keep it.`}</p>
                <div className="row wrap">
                  <button
                    className="btn danger onb-touch"
                    type="button"
                    disabled={busy}
                    onClick={() => void run('retire')}
                  >
                    Yes, take it out of use
                  </button>
                  <button
                    className="btn onb-touch"
                    type="button"
                    disabled={busy}
                    onClick={() => setRetiring(false)}
                  >
                    Keep it
                  </button>
                </div>
              </div>
            ) : (
              <div className="row wrap">
                <button className="btn onb-touch" type="button" onClick={() => setEditing(true)}>
                  Change the words
                </button>
                <button className="btn onb-touch" type="button" onClick={() => setRetiring(true)}>
                  Take out of use
                </button>
              </div>
            )}
          </>
        )}
        {problem ? (
          <p className="errtext" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
    </li>
  )
}

// Where the brand's product pictures are kept when that is not its own website. Only the platform owner sees this
// field: a brand admin can neither see it nor change it.
function ImageHost(props: { brandId: string; current: string | null; onChanged: () => Promise<void> }) {
  const [host, setHost] = useState(props.current ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const save = async (value: string | null) => {
    setBusy(true)
    setProblem(null)
    setSaved(false)
    try {
      const done = await api(imageHostReply, 'PUT', `/brands/${props.brandId}/photos/image-host`, {
        host: value,
      })
      setHost(done.imageHost ?? '')
      setSaved(true)
      await props.onChanged()
    } catch (error) {
      setProblem(problemOf(error, 'That did not work.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="sec" aria-labelledby="h-image-host">
      <div className="sec-head">
        <h2 id="h-image-host">Image host</h2>
      </div>
      <form
        className="panel pad stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save(host.trim() === '' ? null : host.trim())
        }}
      >
        <div className="field">
          <label htmlFor="image-host">
            Where your product pictures are stored, if not on your own website
          </label>
          <input
            id="image-host"
            className="input onb-touch"
            autoComplete="off"
            spellCheck={false}
            placeholder="images.example.com"
            value={host}
            onChange={(event) => setHost(event.target.value)}
          />
          <span className="hint">Only this exact host name. Pictures are read from it, never pages.</span>
        </div>
        {problem ? (
          <p className="errtext" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="row wrap">
          <button className="btn primary onb-touch" type="submit" disabled={busy}>
            Save the image host
          </button>
          {props.current !== null ? (
            <button className="btn onb-touch" type="button" disabled={busy} onClick={() => void save(null)}>
              Remove it
            </button>
          ) : null}
          {saved ? (
            <span className="muted small" role="status">
              Saved.
            </span>
          ) : null}
        </div>
      </form>
    </section>
  )
}

// A photo taken out of use stays while any post made with it may be shown; the owner may delete it for good once no post
// was made with it.
function Retired(props: { brandId: string; photo: Photo; onChanged: () => Promise<void> }) {
  const { brandId, photo } = props
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const remove = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await api(okReply, 'DELETE', `/brands/${brandId}/photos/${photo.id}`)
      await props.onChanged()
    } catch (error) {
      setProblem(problemOf(error, 'That did not work.'))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className="panel pad photo-card" data-photo={photo.id}>
      <div className="stack">
        <p>
          <strong>{photo.kind === 'finished' ? photo.alt : photo.subject}</strong>
        </p>
        <p className="muted small">
          {photo.kind === 'finished' ? 'Finished picture. ' : ''}Out of use. Posts already made with it keep
          it.
        </p>
        {confirming ? (
          <div className="callout warn" role="alert">
            <p>{`This deletes the ${photo.kind === 'finished' ? 'picture' : 'photo'} for good. It cannot be undone.`}</p>
            <div className="row wrap">
              <button
                className="btn danger onb-touch"
                type="button"
                disabled={busy}
                onClick={() => void remove()}
              >
                Yes, delete it
              </button>
              <button
                className="btn onb-touch"
                type="button"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <div className="row wrap">
            <button className="btn onb-touch" type="button" onClick={() => setConfirming(true)}>
              Delete for good
            </button>
          </div>
        )}
        {problem ? (
          <p className="errtext" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
    </li>
  )
}

export function PhotosScreen({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const role = roleIn(session, brandId)
  const loaded = useLoad(() => api(photosReply, 'GET', `/brands/${brandId}/photos`), brandId)
  const refresh = loaded.refresh

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Photos</h1>
          <p className="muted">
            Your posts are made from these real photos. A post about a product uses your photo of that
            product.
          </p>
        </div>
      </div>
      {role !== 'owner' && role !== 'brand_admin' ? (
        <div className="callout">Only the owner and a brand admin can change the photos.</div>
      ) : null}
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="the photos" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' && (role === 'owner' || role === 'brand_admin') ? (
        <>
          <section className="sec" aria-labelledby="h-library">
            <div className="sec-head">
              <h2 id="h-library">Your photos</h2>
              <span className="muted small">
                {loaded.data.limits.live} in use (up to {loaded.data.limits.liveMax})
              </span>
            </div>
            {loaded.data.photos.filter((photo) => photo.status === 'active' && photo.kind === 'photo')
              .length === 0 ? (
              <div className="callout">
                No photos yet. Posts use a plain text picture until you add one below.
              </div>
            ) : (
              <ul className="photo-list">
                {loaded.data.photos
                  .filter((photo) => photo.status === 'active' && photo.kind === 'photo')
                  .map((photo) => (
                    <Own key={photo.id} brandId={brandId} photo={photo} onChanged={refresh} />
                  ))}
              </ul>
            )}
          </section>
          <Upload brandId={brandId} onAdded={refresh} />
          <section className="sec" aria-labelledby="h-finished">
            <div className="sec-head">
              <h2 id="h-finished">Finished pictures</h2>
              <span className="muted small">{loaded.data.limits.finished} in use</span>
            </div>
            <p className="muted small">
              Pictures you made elsewhere, such as in Canva, with their words already in them. A post uses one
              exactly as it is. Choose it on the post itself with Use a finished picture.
            </p>
            {loaded.data.photos.some((photo) => photo.status === 'active' && photo.kind === 'finished') ? (
              <ul className="photo-list">
                {loaded.data.photos
                  .filter((photo) => photo.status === 'active' && photo.kind === 'finished')
                  .map((photo) => (
                    <Own key={photo.id} brandId={brandId} photo={photo} onChanged={refresh} />
                  ))}
              </ul>
            ) : (
              <div className="callout">No finished pictures yet.</div>
            )}
          </section>
          <Upload brandId={brandId} onAdded={refresh} finished />
          <Website brandId={brandId} data={loaded.data} onChanged={refresh} />
          {session.platformOwner ? (
            <ImageHost
              key={loaded.data.imageHost ?? ''}
              brandId={brandId}
              current={loaded.data.imageHost ?? null}
              onChanged={refresh}
            />
          ) : null}
          {loaded.data.photos.some((photo) => photo.status === 'retired') ? (
            <section className="sec" aria-labelledby="h-retired">
              <div className="sec-head">
                <h2 id="h-retired">Pictures out of use</h2>
              </div>
              <ul className="photo-list">
                {loaded.data.photos
                  .filter((photo) => photo.status === 'retired')
                  .map((photo) => (
                    <Retired key={photo.id} brandId={brandId} photo={photo} onChanged={refresh} />
                  ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </main>
  )
}
