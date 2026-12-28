'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { signIn } from '../api/auth'
import { api, publicApi } from '../api/client'
import { inviteAcceptReply, inviteLookupReply, inviteSignedInReply, sessionReply } from '../api/schemas'
import { AuthShell } from './AuthShell'
import { InviteForm, type InviteState } from './InviteForm'

// Looks up an invite by its token and lets the person accept it. The token is held in memory only.
export function InviteScreen({ token }: { token: string | null }) {
  const router = useRouter()
  const [state, setState] = useState<InviteState>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) {
      setState({ kind: 'invalid' })
      return
    }
    publicApi(inviteLookupReply, 'POST', '/invites/lookup', { token }).then(
      (invite) => setState({ kind: 'ready', invite }),
      () => setState({ kind: 'invalid' }),
    )
  }, [token])

  // Someone already signed in as the invited email adds the business to the account they have: no new password.
  const [signedInAs, setSignedInAs] = useState<string | null>(null)
  useEffect(() => {
    if (state.kind !== 'ready') return
    api(sessionReply, 'GET', '/session').then(
      (session) =>
        setSignedInAs(
          session.user.email.toLowerCase() === state.invite.email.toLowerCase() && !session.enrolmentRequired
            ? session.user.email
            : null,
        ),
      () => setSignedInAs(null),
    )
  }, [state])

  const addToAccount = async () => {
    if (!token) return
    setBusy(true)
    setError(null)
    try {
      await api(inviteSignedInReply, 'POST', '/invites/accept-signed-in', { token })
      router.push('/')
    } catch {
      setError('This business could not be added. The invite may have been used already.')
      setBusy(false)
    }
  }

  const submit = async (name: string, password: string) => {
    if (state.kind !== 'ready' || !token) return
    setBusy(true)
    setError(null)
    try {
      await publicApi(inviteAcceptReply, 'POST', '/invites/accept', { token, name, password })
      const result = await signIn(state.invite.email, password)
      router.push(result.kind === 'signed_in' && !result.session.enrolmentRequired ? '/' : '/enrol')
    } catch {
      setError('The invite could not be accepted. Check the password rules and try again.')
      setBusy(false)
    }
  }
  return (
    <AuthShell>
      <meta name="referrer" content="no-referrer" />
      {state.kind === 'ready' && signedInAs ? (
        <section className="auth-card">
          <h1>Add {state.invite.brandName} to your account</h1>
          <p>
            You are signed in as {signedInAs}. This business will be added to the account you already have,
            with the same password.
          </p>
          <p className="muted small">
            By adding it you agree to the{' '}
            <Link href="/terms" target="_blank">
              service terms
            </Link>{' '}
            for this business too.
          </p>
          {error ? (
            <p className="callout warn" role="alert">
              {error}
            </p>
          ) : null}
          <button className="btn primary" type="button" disabled={busy} onClick={() => void addToAccount()}>
            Add this business to my account
          </button>
        </section>
      ) : (
        <InviteForm state={state} busy={busy} error={error} onSubmit={(n, p) => void submit(n, p)} />
      )}
    </AuthShell>
  )
}
