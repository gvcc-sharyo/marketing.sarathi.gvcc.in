'use client'
import { useEffect, useRef, useState } from 'react'
import { codeMessage, signIn, signInMessage, verifyBackupCode, verifyTotp } from '../../api/auth'
import { SignInForm } from '../../auth/SignInForm'
import { VerifyForm } from '../../auth/VerifyForm'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

// Sign in without leaving the public site: the same two steps as the sign-in page (password, then the 6-digit code
// for everyone but viewers), in a dialog over the homepage. When it is done the front page shows the person's own
// home; a person who still has to set up the second factor goes to that page.
export function SignInDialog(props: { onClose: () => void; onSignedIn: () => void; onEnrol: () => void }) {
  const { onClose, onSignedIn, onEnrol } = props
  const [step, setStep] = useState<'password' | 'code'>('password')
  const [useBackup, setUseBackup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)

  // The page behind does not scroll, focus starts in the dialog and goes back to what opened it.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = before
      opener?.focus?.()
    }
  }, [])
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('input')?.focus()
  }, [step])

  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab' || !panel.current) return
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const submitPassword = async (email: string, password: string) => {
    setBusy(true)
    setError(null)
    try {
      const result = await signIn(email, password)
      if (result.kind === 'second_factor') {
        setStep('code')
        setBusy(false)
      } else if (result.session.enrolmentRequired) {
        onEnrol()
      } else {
        onSignedIn()
      }
    } catch (e) {
      setError(signInMessage(e))
      setBusy(false)
    }
  }
  const submitCode = async (code: string) => {
    setBusy(true)
    setError(null)
    try {
      await (useBackup ? verifyBackupCode(code) : verifyTotp(code))
      onSignedIn()
    } catch (e) {
      setError(codeMessage(e))
      setBusy(false)
    }
  }

  return (
    <div className="signin-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="signin-panel"
        role="dialog"
        aria-modal="true"
        aria-label={step === 'password' ? 'Sign in' : 'Enter your code'}
        ref={panel}
        onKeyDown={onKey}
      >
        <button className="signin-close" type="button" aria-label="Close" onClick={onClose}>
          ×
        </button>
        <div className="stack-l">
          {step === 'password' ? (
            <SignInForm busy={busy} error={error} onSubmit={(e, p) => void submitPassword(e, p)} />
          ) : (
            <VerifyForm
              useBackup={useBackup}
              busy={busy}
              error={error}
              onSubmit={(c) => void submitCode(c)}
              onToggle={() => {
                setUseBackup((v) => !v)
                setError(null)
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
