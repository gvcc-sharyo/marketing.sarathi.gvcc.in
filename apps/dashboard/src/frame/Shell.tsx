'use client'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { signOut } from '../api/auth'
import { api } from '../api/client'
import { brandsReply } from '../api/schemas'
import { loadSession } from '../api/session'
import { useLoad } from '../api/use-load'
import { AppBar } from './AppBar'
import { shouldPollOverdue, stopTarget, popupTarget } from './gating'
import { LoadError } from './LoadError'
import { OverdueWatcher, useOverdueAll } from './OverdueWatcher'
import { ShellContext } from './shell-context'

// Wraps every signed-in screen. It loads the session once, watches overdue approvals across all the person's
// brands, and owns the pop-up, so the pop-up opens over whatever screen they are on and no navigation
// removes it. A brand screen draws its own top bar and banners (Frame); the others get the AppBar.
export function Shell({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const loaded = useLoad(loadSession, 'session')
  const session = loaded.state === 'ready' ? loaded.data : null
  const { overdue, reload } = useOverdueAll(session !== null && shouldPollOverdue(session))
  // Who is a customer (every business of theirs is self-serve) decides the words of the stop button.
  const brandList = useLoad(() => api(brandsReply, 'GET', '/brands'), 'front-brands')

  useEffect(() => {
    if (session?.enrolmentRequired) router.replace('/enrol')
  }, [session, router])

  if (loaded.state === 'loading') return <p className="page muted">Loading…</p>
  if (loaded.state === 'error') {
    return (
      <div className="page">
        <LoadError what="your account" error={loaded.error} onRetry={loaded.retry} />
      </div>
    )
  }
  if (!session || session.enrolmentRequired) return <p className="page muted">Loading…</p>
  const onBrandScreen = pathname.startsWith('/b/')
  const mine = brandList.state === 'ready' ? brandList.data.brands : []
  const customer = !session.platformOwner && mine.length > 0 && mine.every((b) => b.selfServe)
  const adminOf = mine.filter((b) => b.role === 'brand_admin')
  const stopHref = customer
    ? adminOf.length === 0
      ? null
      : adminOf.length === 1
        ? `/b/${adminOf[0]!.id}/agents#stop`
        : '/businesses'
    : stopTarget(session)
  const leave = () =>
    void signOut().then(
      () => router.push('/sign-in'),
      () => router.push('/sign-in'),
    )
  return (
    <ShellContext value={{ session, overdue, reload }}>
      <div id="app-root" inert={popupTarget(overdue) !== null}>
        {onBrandScreen ? (
          children
        ) : (
          <div className="col">
            <AppBar
              userName={session.user.name}
              overdue={overdue}
              stopHref={stopHref}
              stopLabel={customer ? 'Stop all' : 'Stop'}
              onSignOut={leave}
            />
            {children}
          </div>
        )}
      </div>
      <OverdueWatcher overdue={overdue} reload={reload} />
    </ShellContext>
  )
}
