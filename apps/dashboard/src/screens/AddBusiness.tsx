'use client'
import Link from 'next/link'
import { useState } from 'react'
import { ApiError, api } from '../api/client'
import { signUpReply } from '../api/schemas'
import { refusalWords } from './onboarding-words'

function words(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'The platform could not be reached. Check your connection and try again.'
    if (error.code === 'sign_up_closed') return 'Adding a business is not open yet. Ask GVCC.'
    if (error.code === 'too_many_businesses') return error.message
    if (error.code === 'not_a_customer') return 'Only a customer can add a business here.'
  }
  return refusalWords(
    error,
    'The business could not be added. Check the name and the website, then try again.',
  )
}

// A customer adds another business to their own account (docs/mockups/c-businesses.html "Add a business"): a name
// and a website, then the same shop as the first one.
export function AddBusiness() {
  const [businessName, setBusinessName] = useState('')
  const [siteUrl, setSiteUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const made = await api(signUpReply, 'POST', '/account/businesses', { businessName, siteUrl })
      // A whole new page load, so the session is read again and already includes the new business.
      window.location.assign(`/b/${made.brandId}/order`)
    } catch (e) {
      setError(words(e))
      setBusy(false)
    }
  }
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Add a business</h1>
          <p>
            Each business has its own services, accounts, approvals and spending. You choose its services
            next, and nothing is charged until you pay.
          </p>
        </div>
      </div>
      <form className="panel pad stack" onSubmit={(e) => void submit(e)}>
        <div>
          <label htmlFor="biz-name">Business name</label>
          <input
            id="biz-name"
            className="input"
            required
            minLength={2}
            maxLength={120}
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="biz-site">Website</label>
          <input
            id="biz-site"
            className="input"
            required
            placeholder="yourbusiness.com"
            value={siteUrl}
            onChange={(e) => setSiteUrl(e.target.value)}
          />
        </div>
        {error ? (
          <p className="errtext" role="alert">
            {error}
          </p>
        ) : null}
        <div className="row wrap gap10">
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Adding…' : 'Add and choose services'}
          </button>
          <Link className="btn" href="/businesses">
            Cancel
          </Link>
        </div>
      </form>
    </main>
  )
}
