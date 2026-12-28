'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { signIn } from '../../api/auth'
import { ApiError, publicApi } from '../../api/client'
import { signUpReply } from '../../api/schemas'
import { ErrorLine } from '../../auth/AuthShell'

// What to tell a visitor when sign-up is refused; one plain sentence, naming the field when the core did.
export function signUpMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'The platform could not be reached. Check your connection and try again.'
    if (error.code === 'sign_up_closed') return 'Sign-up is not open yet. Ask for an invitation.'
    if (error.code === 'account_exists')
      return 'There is already an account for this email address. Use “I already have an account” to sign in.'
    if (error.status === 429) return 'Too many attempts. Try again in a few minutes.'
    if (error.code === 'invalid_request' && Array.isArray(error.details)) {
      const fields = error.details.map((d) => (d as { path?: unknown }).path)
      if (fields.includes('password')) return 'Your password is too short. Use a longer one.'
      if (fields.includes('email')) return 'Check your email address.'
      if (fields.includes('siteUrl')) return 'Check your website address.'
      if (fields.includes('businessName')) return 'Type your business name.'
      if (fields.includes('name')) return 'Type your name.'
    }
    if (error.code === 'invalid_request' && error.message) return error.message
  }
  return 'Your account could not be made. Try again in a moment.'
}

// Create your account (docs/mockups/billing.html). The account and the business are made together, the person is
// signed in, and they go to choose their services. If a second sign-in step is needed (not on staging) it comes first
// and the shop follows.
export function SignUpForm() {
  const router = useRouter()
  const [businessName, setBusinessName] = useState('')
  const [siteUrl, setSiteUrl] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const made = await publicApi(signUpReply, 'POST', '/sign-up', {
        businessName,
        siteUrl,
        name,
        email: email.trim(),
        password,
      })
      const shop = `/b/${made.brandId}/order`
      const result = await signIn(email.trim(), password)
      if (result.kind === 'second_factor') router.push('/sign-in')
      else if (result.session.enrolmentRequired) router.push(`/enrol?next=${encodeURIComponent(shop)}`)
      else router.push(shop)
    } catch (e) {
      setError(signUpMessage(e))
      setBusy(false)
    }
  }

  return (
    <form className="panel pad stack-l" onSubmit={(e) => void submit(e)}>
      <h2 className="head-18">Create your account</h2>
      <div className="field">
        <label htmlFor="biz">Business name</label>
        <input
          className="input"
          id="biz"
          required
          minLength={2}
          autoComplete="organization"
          value={businessName}
          onChange={(e) => setBusinessName(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="site">Website or product page</label>
        <input
          className="input"
          id="site"
          required
          placeholder="https://"
          autoComplete="url"
          value={siteUrl}
          onChange={(e) => setSiteUrl(e.target.value)}
        />
        <p className="small sub">We only read public pages. You can change it later.</p>
      </div>
      <div className="field">
        <label htmlFor="nm">Your name</label>
        <input
          className="input"
          id="nm"
          required
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="em">Your email</label>
        <input
          className="input"
          id="em"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="pw">Password</label>
        <input
          className="input"
          id="pw"
          type="password"
          required
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <p className="small sub">
        Next you choose your services. Where a second sign-in step (an authenticator app) is on, you set it up
        first, as everyone does.
      </p>
      <p className="small sub">
        By creating an account you agree to the{' '}
        <Link href="/terms" target="_blank">
          service terms
        </Link>{' '}
        and confirm that you are 18 or older. The{' '}
        <Link href="/privacy" target="_blank">
          privacy notice
        </Link>{' '}
        says how we use these details. Each opens in a new tab.
      </p>
      <ErrorLine error={error} />
      <div className="row">
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Creating your account…' : 'Create account and choose services'}
        </button>
        <Link className="btn ghost" href="/sign-in">
          I already have an account
        </Link>
      </div>
    </form>
  )
}
