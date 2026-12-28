'use client'
import { useEffect, useState } from 'react'
import { ConfirmEmail } from '../../../auth/ConfirmEmail'

// The confirmation email links to /confirm-email?token=... As for invites, the token is read once, removed from the
// address bar and history, and held in memory only.
export default function ConfirmEmailPage() {
  const [token, setToken] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    const found = new URLSearchParams(window.location.search).get('token')
    window.history.replaceState(null, '', window.location.pathname)
    // Development runs this effect twice; the second pass finds the address already cleaned and keeps the first.
    setToken((previous) => previous ?? (found && /^[A-Za-z0-9._-]+$/.test(found) ? found : null))
  }, [])
  if (token === undefined) return <p className="page muted">Opening your link…</p>
  return <ConfirmEmail token={token} />
}
