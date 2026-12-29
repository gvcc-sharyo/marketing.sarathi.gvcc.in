'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ApiError, api } from '../api/client'
import { prospectCreatedReply, reportStartedReply } from '../api/schemas'
import { useShell } from '../frame/shell-context'
import { competitorDomain } from './competitor-domain'
import { failureWords } from './onboarding-words'
import { ADDRESS_ERROR } from './report-words'

interface Fields {
  site: string
  name: string
  others: string
  place: string
  comps: [string, string, string]
}
export const EMPTY_FIELDS: Fields = { site: '', name: '', others: '', place: '', comps: ['', '', ''] }

const ADDRESS = /^https?:\/\/[^\s/]+/i

// The fields under "Add more detail (optional)"; competitors are in-comp-0 to in-comp-2.
const OPTIONAL_IDS = new Set(['in-others', 'in-place'])
const hasDetail = (f: Fields): boolean =>
  f.others.trim() !== '' || f.place.trim() !== '' || f.comps.some((c) => c.trim() !== '')
const COMPETITOR_EXAMPLES = ['example.com', 'example.in', 'www.example.co.in'] as const
const COMPETITOR_HINT = 'Just the website. A full link is fine: we keep only the domain.'

// What is sent to the core: blanks left out, names split at commas, competitors cut down to a bare domain.
function bodyOf(f: Fields) {
  const body: {
    siteUrl: string
    businessName: string
    otherNames: string[]
    competitors: string[]
    place?: string
  } = {
    siteUrl: f.site.trim(),
    businessName: f.name.trim(),
    otherNames: f.others
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n !== ''),
    competitors: f.comps.map(competitorDomain).filter((c) => c !== ''),
  }
  if (f.place.trim() !== '') body.place = f.place.trim()
  return body
}

// The core's 400 invalid_request names each refused field by path; the form field that path belongs to.
function fieldIdOf(path: string): string | null {
  const [head, index] = path.split('.')
  if (head === 'siteUrl') return 'in-site'
  if (head === 'businessName') return 'in-name'
  if (head === 'otherNames') return 'in-others'
  if (head === 'place') return 'in-place'
  if (head === 'competitors') return `in-comp-${index ?? '0'}`
  return null
}

function Field(props: {
  id: string
  label: string
  value: string
  hint?: string
  placeholder?: string
  error: string | undefined
  type?: string
  onChange: (value: string) => void
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <input
        id={props.id}
        className={`input onb-touch${props.error ? ' err' : ''}`}
        type={props.type ?? 'text'}
        inputMode={props.type === 'url' ? 'url' : undefined}
        autoComplete="off"
        placeholder={props.placeholder}
        value={props.value}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={props.error ? `${props.id}-error` : undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.hint ? <p className="muted small">{props.hint}</p> : null}
      {props.error ? (
        <p className="errtext" id={`${props.id}-error`}>
          {props.error}
        </p>
      ) : null}
    </div>
  )
}

// The form of a website check. With a brand it starts the report on that brand; without one it first adds the
// business as a prospect (a site that is already a prospect is used again).
export function ReportForm(props: {
  brandId: string | null
  initial?: Fields
  onStarted: (brandId: string, reportId: string) => void
}) {
  const [f, setF] = useState<Fields>(props.initial ?? EMPTY_FIELDS)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [more, setMore] = useState(() => hasDetail(props.initial ?? EMPTY_FIELDS))
  const set = (patch: Partial<Fields>) => setF((now) => ({ ...now, ...patch }))

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const found: Record<string, string> = {}
    if (!ADDRESS.test(f.site.trim())) found['in-site'] = ADDRESS_ERROR
    if (f.name.trim() === '') found['in-name'] = 'Give the business name.'
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    const body = bodyOf(f)
    try {
      let brandId = props.brandId
      if (!brandId) {
        try {
          brandId = (
            await api(prospectCreatedReply, 'POST', '/prospects', {
              siteUrl: body.siteUrl,
              businessName: body.businessName,
            })
          ).brandId
        } catch (error) {
          const existing =
            error instanceof ApiError && error.code === 'prospect_exists'
              ? (error.details as { brandId?: unknown } | undefined)?.brandId
              : undefined
          if (typeof existing !== 'string') throw error
          brandId = existing
        }
      }
      const started = await api(reportStartedReply, 'POST', `/brands/${brandId}/reports`, body)
      props.onStarted(brandId, started.reportId)
    } catch (error) {
      const fields: Record<string, string> = {}
      let rest: string | null = null
      if (error instanceof ApiError && error.code === 'invalid_request' && Array.isArray(error.details)) {
        for (const issue of error.details as { path?: unknown; message?: unknown }[]) {
          const message = typeof issue.message === 'string' ? issue.message : 'Check this value.'
          const id = typeof issue.path === 'string' ? fieldIdOf(issue.path) : null
          if (id) fields[id] = message
          else rest = message
        }
      } else {
        rest = failureWords(error, 'The check could not be started. Try again.')
      }
      setErrors(fields)
      setFormError(rest)
    } finally {
      setBusy(false)
    }
  }

  // The optional fields stay folded unless one is filled in or the core refused one of them.
  const optionalError = Object.keys(errors).some((id) => OPTIONAL_IDS.has(id) || id.startsWith('in-comp-'))
  const showMore = more || optionalError

  return (
    <form className="panel pad stack" onSubmit={(event) => void submit(event)} noValidate>
      <Field
        id="in-site"
        label="Website address"
        type="url"
        placeholder="https://example.com"
        value={f.site}
        error={errors['in-site']}
        onChange={(site) => set({ site })}
      />
      <Field
        id="in-name"
        label="Business name"
        value={f.name}
        error={errors['in-name']}
        onChange={(name) => set({ name })}
      />
      <details
        className="rep-more"
        open={showMore}
        onToggle={(event) => setMore((event.currentTarget as HTMLDetailsElement).open)}
      >
        <summary>Add more detail (optional)</summary>
        <div className="stack rep-more-body">
          <Field
            id="in-others"
            label="Other names it uses (optional)"
            hint="Put a comma between names."
            placeholder="Example Traders, Ex Co"
            value={f.others}
            error={errors['in-others']}
            onChange={(others) => set({ others })}
          />
          <Field
            id="in-place"
            label="Place (optional)"
            placeholder="Pune"
            value={f.place}
            error={errors['in-place']}
            onChange={(place) => set({ place })}
          />
          {[0, 1, 2].map((i) => (
            <Field
              key={i}
              id={`in-comp-${i}`}
              label={`Competitor ${i + 1} (optional)`}
              placeholder={COMPETITOR_EXAMPLES[i]}
              hint={i === 0 ? COMPETITOR_HINT : undefined}
              value={f.comps[i] ?? ''}
              error={errors[`in-comp-${i}`]}
              onChange={(value) =>
                set({ comps: f.comps.map((c, at) => (at === i ? value : c)) as Fields['comps'] })
              }
            />
          ))}
        </div>
      </details>
      {formError ? (
        <p className="errtext" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="row">
        <button className="btn primary onb-touch" type="submit" disabled={busy}>
          {busy ? 'Starting…' : 'Check this website'}
        </button>
        <span className="muted small">It takes about two minutes and costs us a few cents.</span>
      </div>
    </form>
  )
}

export function CheckWebsiteScreen() {
  const router = useRouter()
  const { session } = useShell()
  if (!session.platformOwner) {
    return (
      <main id="content" className="page">
        <div className="callout warn" role="alert">
          Only the platform owner can check a website.
        </div>
      </main>
    )
  }
  return (
    <main id="content" className="page narrow">
      <div className="rep-form-col">
        <p className="small">
          <Link href="/brands">Back to all brands</Link>
        </p>
        <div className="page-head">
          <div>
            <h1>Check a website</h1>
            <p>We read the public pages of the site and ask an AI assistant the questions its buyers ask.</p>
          </div>
        </div>
        <ReportForm
          brandId={null}
          onStarted={(brandId, reportId) => router.push(`/b/${brandId}/reports/${reportId}`)}
        />
      </div>
    </main>
  )
}
