'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ApiError, api } from '../api/client'
import { brandCreatedReply, inviteCreatedReply, okReply } from '../api/schemas'
import { useShell } from '../frame/shell-context'
import { SERVICE_NAMES } from './customer-words'

// An address name made of letters, digits and hyphens, from what a person typed as the business name.
export function slugOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const rupeesToMicros = (rupees: string): string | undefined => {
  const clean = rupees.replace(/[,\s]/g, '')
  return /^\d{1,12}$/.test(clean) ? `${BigInt(clean) * 1_000_000n}` : undefined
}
const today = () => new Date().toISOString().slice(0, 10)
const inAMonth = () => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + 30)
  return d.toISOString().slice(0, 10)
}

function failureText(error: unknown, step: 'business' | 'services' | 'invite'): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'The platform could not be reached. Try again.'
    if (error.code === 'slug_taken') return 'A business with that address name already exists.'
    if (error.code === 'mail_not_sent')
      return 'The invite email could not be sent. Press the button again to retry the invite.'
    if (error.status === 403) return 'Only the platform owner can do this.'
  }
  return step === 'business'
    ? 'The business could not be added. Try again.'
    : step === 'services'
      ? 'The services could not be set. Press the button again to retry.'
      : 'The invite could not be sent. Press the button again to retry the invite.'
}

// The platform owner adds a business that buys from the storefront: it is created self-serve, given the chosen
// services, and its first customer is invited as the business's admin. Each step runs once; after a failure the
// button goes on from the step that failed and never creates the business twice.
export function AddCustomer() {
  const { session } = useShell()
  const router = useRouter()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugEdited, setSlugEdited] = useState(false)
  const [email, setEmail] = useState('')
  const [chosen, setChosen] = useState<Record<string, boolean>>({})
  const [fees, setFees] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ brandId: string; services: boolean } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  if (!session.platformOwner) {
    return (
      <main id="content" className="page">
        <p>Only the platform owner can add a business.</p>
      </main>
    )
  }

  const keys = Object.keys(SERVICE_NAMES).filter((k) => chosen[k])
  const submit = async () => {
    if (busy) return
    if (!name.trim()) return setError('Enter the business name.')
    if (!/^[a-z0-9-]{3,60}$/.test(slug || slugOf(name)))
      return setError('The address name needs 3 to 60 letters, digits or hyphens.')
    if (!EMAIL.test(email.trim())) return setError('Enter an email address, such as name@example.com.')
    if (keys.length === 0) return setError('Choose at least one service.')
    setBusy(true)
    setError(null)
    let step: 'business' | 'services' | 'invite' = 'business'
    try {
      let brandId = done?.brandId
      if (!brandId) {
        const made = await api(brandCreatedReply, 'POST', '/brands', {
          name: name.trim(),
          slug: slug || slugOf(name),
        })
        brandId = made.id
        setDone({ brandId, services: false })
      }
      if (!done?.services) {
        step = 'services'
        const start = today()
        const end = inAMonth()
        await api(okReply, 'PUT', `/brands/${brandId}/services`, {
          services: keys.map((key) => {
            const fee = rupeesToMicros(fees[key] ?? '')
            return {
              key,
              state: 'working',
              periodStart: start,
              periodEnd: end,
              ...(fee ? { monthlyFeeInrMicros: fee } : {}),
            }
          }),
        })
        setDone({ brandId, services: true })
      }
      step = 'invite'
      await api(inviteCreatedReply, 'POST', `/brands/${brandId}/users/invites`, {
        email: email.trim(),
        role: 'brand_admin',
      })
      setNotice(`Invite sent to ${email.trim()}. It lasts 72 hours and works once.`)
      router.push(`/b/${brandId}`)
    } catch (e) {
      const text = failureText(e, step)
      setError(step === 'business' ? text : `The business was added. ${text}`)
    }
    setBusy(false)
  }

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Add a customer business</h1>
          <p>
            Create the business, choose the services it has bought, and invite the person who will manage it.
          </p>
        </div>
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
          <label htmlFor="add-name">Business name</label>
          <input
            id="add-name"
            className="input"
            value={name}
            disabled={done !== null}
            onChange={(event) => {
              setName(event.target.value)
              if (!slugEdited) setSlug(slugOf(event.target.value))
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="add-slug">Address name</label>
          <input
            id="add-slug"
            className="input"
            value={slug}
            disabled={done !== null}
            onChange={(event) => {
              setSlugEdited(true)
              setSlug(event.target.value)
            }}
          />
          <span className="hint">Letters, digits and hyphens. It cannot be changed later.</span>
        </div>
        <fieldset className="stack">
          <legend>Services bought</legend>
          {Object.entries(SERVICE_NAMES).map(([key, label]) => (
            <div key={key} className="row wrap">
              <button
                type="button"
                className={`btn sm ${chosen[key] ? 'primary' : ''}`}
                aria-pressed={Boolean(chosen[key])}
                disabled={done?.services}
                onClick={() => setChosen((c) => ({ ...c, [key]: !c[key] }))}
              >
                {label}
              </button>
              {chosen[key] ? (
                <input
                  id={`fee-${key}`}
                  className="input"
                  inputMode="numeric"
                  placeholder="Monthly fee in rupees (optional)"
                  aria-label={`Monthly fee for ${label}`}
                  value={fees[key] ?? ''}
                  disabled={done?.services}
                  onChange={(event) => setFees((f) => ({ ...f, [key]: event.target.value }))}
                />
              ) : null}
            </div>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="add-email">First customer’s email</label>
          <input
            id="add-email"
            className="input"
            type="email"
            autoComplete="off"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <span className="hint">
            They are invited as the business’s admin and sign in with their own account.
          </span>
        </div>
        {error ? (
          <p className="errtext" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="callout" role="status">
            {notice}
          </p>
        ) : null}
        <div className="row">
          <button className="btn primary" type="submit" disabled={busy}>
            Add the business
          </button>
        </div>
      </form>
    </main>
  )
}
