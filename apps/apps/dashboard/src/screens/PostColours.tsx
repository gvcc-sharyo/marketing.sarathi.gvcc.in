'use client'
import { useEffect, useState } from 'react'
import { ApiError, api } from '../api/client'
import { postColoursReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { LoadError } from '../frame/LoadError'

// The colours of the pictures made for this brand's posts (R40): three #rrggbb values the owner types once. The
// standard colours match the core's own (DEFAULT_POST_COLOURS in @mkt/shared; the dashboard does not depend on it).
export const STANDARD_COLOURS = { background: '#14213d', text: '#ffffff', accent: '#fca311' }
type Colours = typeof STANDARD_COLOURS
const FIELDS: Array<{ key: keyof Colours; label: string; hint: string }> = [
  { key: 'background', label: 'Background', hint: 'Behind the words, like #14213d.' },
  { key: 'text', label: 'Text', hint: 'Must be easy to read on the background.' },
  { key: 'accent', label: 'Accent', hint: 'The small touch of colour.' },
]
const HEX = /^#[0-9a-fA-F]{6}$/

// A colour that is not yet a full #rrggbb is not drawn: the preview keeps the standard one until it is.
const shown = (value: string, standard: string) => (HEX.test(value.trim()) ? value.trim() : standard)

function Preview({ colours }: { colours: Colours }) {
  const bg = shown(colours.background, STANDARD_COLOURS.background)
  const text = shown(colours.text, STANDARD_COLOURS.text)
  const accent = shown(colours.accent, STANDARD_COLOURS.accent)
  return (
    <svg
      className="colour-preview"
      viewBox="0 0 160 160"
      role="img"
      aria-label="A preview of a post picture in these colours"
    >
      <rect width="160" height="160" fill={bg} />
      <rect x="16" y="20" width="36" height="6" fill={accent} />
      <text x="16" y="64" fill={text} fontSize="16" fontWeight="700" fontFamily="sans-serif">
        Your headline
      </text>
      <text x="16" y="86" fill={text} fontSize="10" fontFamily="sans-serif">
        A line under it
      </text>
      <text x="16" y="144" fill={accent} fontSize="9" fontFamily="sans-serif">
        Your brand
      </text>
    </svg>
  )
}

export function PostColoursSection({ brandId }: { brandId: string }) {
  const loaded = useLoad(() => api(postColoursReply, 'GET', `/brands/${brandId}/post-colours`), brandId)
  const [form, setForm] = useState<Colours>(STANDARD_COLOURS)
  const [own, setOwn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (loaded.state === 'ready') {
      setForm(loaded.data.colours ?? STANDARD_COLOURS)
      setOwn(loaded.data.colours !== null)
    }
  }, [loaded.state, loaded.data])

  const send = async (colours: Colours | null) => {
    setBusy(true)
    setDone(null)
    setProblem(null)
    try {
      const stored = await api(postColoursReply, 'PUT', `/brands/${brandId}/post-colours`, { colours })
      setForm(stored.colours ?? STANDARD_COLOURS)
      setOwn(stored.colours !== null)
      setDone(
        stored.colours
          ? 'Saved. New posts use these colours. Posts already written keep theirs.'
          : 'Back to the standard colours for new posts.',
      )
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.code === 'colours_refused' && error.message
          ? error.message
          : error instanceof ApiError && error.status === 0
            ? 'The platform could not be reached. Try again.'
            : 'The colours could not be saved. Try again in a moment.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="sec" aria-labelledby="h-colours">
      <div className="sec-head">
        <h2 id="h-colours">Colours for post pictures</h2>
      </div>
      {loaded.state === 'error' ? (
        <LoadError what="the post colours" error={loaded.error} onRetry={loaded.retry} />
      ) : loaded.state === 'loading' ? (
        <p className="muted">Loading…</p>
      ) : (
        <form
          className="panel pad stack"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void send({
              background: form.background.trim(),
              text: form.text.trim(),
              accent: form.accent.trim(),
            })
          }}
        >
          <p className="muted small">
            {own ? 'Your own colours are in use.' : 'The standard colours are in use.'} Type each colour like
            #14213d. The picture of every new post is made in these colours; no AI image is used.
          </p>
          {problem ? (
            <p className="errtext" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="colour-fields">
            {FIELDS.map((field) => (
              <div className="field" key={field.key}>
                <label htmlFor={`colour-${field.key}`}>{field.label}</label>
                <input
                  id={`colour-${field.key}`}
                  className="input onb-touch"
                  autoComplete="off"
                  spellCheck={false}
                  value={form[field.key]}
                  onChange={(event) => {
                    setForm({ ...form, [field.key]: event.target.value })
                    setDone(null)
                  }}
                />
                <span className="hint">{field.hint}</span>
              </div>
            ))}
          </div>
          <Preview colours={form} />
          <div className="row wrap">
            <button className="btn primary onb-touch" type="submit" disabled={busy}>
              Save colours
            </button>
            <button className="btn onb-touch" type="button" disabled={busy} onClick={() => void send(null)}>
              Use the standard colours
            </button>
            {done ? (
              <span className="muted small" role="status">
                {done}
              </span>
            ) : null}
          </div>
        </form>
      )}
    </section>
  )
}
