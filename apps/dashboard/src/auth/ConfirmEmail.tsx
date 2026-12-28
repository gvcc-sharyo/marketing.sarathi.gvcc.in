'use client'
import Link from 'next/link'
import { useState } from 'react'
import { openCall } from '../api/client'
import { noContent } from '../api/schemas'
import { failureWords } from '../screens/onboarding-words'
import { AuthShell } from './AuthShell'

// What the link in the confirmation email opens. Confirming waits for a press, so a mail scanner that opens links
// does not confirm an address on someone's behalf.
export function ConfirmEmail({ token }: { token: string | null }) {
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(token ? null : 'This link is not complete.')

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await openCall(noContent, '/confirm-email', { token })
      setDone(true)
    } catch (e) {
      setError(failureWords(e, 'Your address could not be confirmed. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell>
      <section className="auth-card">
        <h1>Confirm your email address</h1>
        {done ? (
          <>
            <p role="status">Your email address is confirmed. Go back to your order and pay.</p>
            <Link className="btn primary" href="/">
              Continue
            </Link>
          </>
        ) : (
          <>
            {error ? (
              <p className="callout warn" role="alert">
                {error} You can ask for a new link on the payment page.
              </p>
            ) : null}
            <button
              className="btn primary"
              type="button"
              disabled={busy || !token}
              onClick={() => void confirm()}
            >
              {busy ? 'Confirming…' : 'Confirm my email address'}
            </button>
          </>
        )}
      </section>
    </AuthShell>
  )
}
