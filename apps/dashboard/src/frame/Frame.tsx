'use client'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { z } from 'zod'
import { signOut } from '../api/auth'
import { api, apiPoll } from '../api/client'
import { brandReply, brandsReply, statusReply } from '../api/schemas'
import { roleIn } from '../api/session'
import { keepIfSame } from '../api/same-data'
import { useLoad } from '../api/use-load'
import { FrameContext } from './frame-context'
import { BusinessPicker } from './BusinessPicker'
import { rememberBrand, switcherBrands } from './gating'
import { LoadError } from './LoadError'
import { menuFor, SideMenu } from './SideMenu'
import { useShell } from './shell-context'
import { StatusBanner } from './StatusBanner'
import { TopBar } from './TopBar'
import { pageTitleFor } from './page-title'

const ROLE_WORDS: Record<string, string> = {
  brand_admin: 'Brand admin',
  approver: 'Approver',
  sales_contact: 'Sales contact',
  viewer: 'Viewer',
}

// The platform owner looking at a self-serve business: its customer's menu (the default, so staging reads like the
// design) or the staff menu with onboarding and settings. The choice is remembered in this browser.
const VIEW_KEY = 'mkt.viewAs'

// A closed business is out of the way: the switcher does not list it (unless it is the one being looked at).
function openBrands<T extends { id: string; status: string }>(list: T[] | null, current: string): T[] | null {
  return list ? list.filter((b) => b.status !== 'closed' || b.id === current) : list
}

const frameData = async (brandId: string, needsBrands: boolean) => {
  const [brand, status, brands] = await Promise.all([
    api(brandReply, 'GET', `/brands/${brandId}`),
    api(statusReply, 'GET', `/brands/${brandId}/status`),
    needsBrands ? api(brandsReply, 'GET', '/brands') : Promise.resolve(null),
  ])
  return { brand, status, brands: brands?.brands ?? null }
}

// The frame around every screen of one brand: top bar, side menu and status banner. The session and the
// overdue pop-up belong to the shell around it, so they are the same on every screen.
export function Frame({ brandId, children }: { brandId: string; children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const { session, overdue } = useShell()
  const loaded = useLoad(() => frameData(brandId, true), brandId)
  const [status, setStatus] = useState<z.infer<typeof statusReply> | null>(null)
  const [view, setView] = useState<'customer' | 'staff'>('customer')
  useEffect(() => {
    try {
      if (window.localStorage.getItem(VIEW_KEY) === 'staff') setView('staff')
    } catch {
      // Storage refused: the default stays.
    }
  }, [])
  const chooseView = (next: 'customer' | 'staff') => {
    setView(next)
    try {
      window.localStorage.setItem(VIEW_KEY, next)
    } catch {
      // Not remembered, still applied for now.
    }
  }
  useEffect(() => {
    if (session.platformOwner) rememberBrand(brandId)
  }, [brandId, session.platformOwner])

  // A screen that changed the kill switch or shadow mode asks for this at once. A failed read changes nothing:
  // the poll below tries again.
  const refreshStatus = useCallback(async () => {
    try {
      const next = await api(statusReply, 'GET', `/brands/${brandId}/status`)
      setStatus((now) => keepIfSame(now, next))
    } catch {
      // Left to the next poll.
    }
  }, [brandId])
  const loadedBrand = loaded.state === 'ready' ? loaded.data.brand : null
  const frameValue = useMemo(
    () => ({
      refreshStatus,
      brand: loadedBrand ? { name: loadedBrand.name, selfServe: loadedBrand.selfServe } : null,
    }),
    [refreshStatus, loadedBrand],
  )

  // The banner follows the kill switch and shadow mode while a person stays on a screen.
  useEffect(() => {
    if (loaded.state !== 'ready') return
    setStatus(loaded.data.status)
    const timer = setInterval(() => {
      apiPoll(statusReply, `/brands/${brandId}/status`).then(
        (next) => setStatus((now) => keepIfSame(now, next)),
        () => {},
      )
    }, 60_000)
    return () => clearInterval(timer)
  }, [loaded.state, loaded.data, brandId])

  if (loaded.state === 'loading') return <p className="page muted">Loading…</p>
  if (loaded.state === 'error') {
    return (
      <div className="page">
        <LoadError what="this brand" error={loaded.error} onRetry={loaded.retry} />
      </div>
    )
  }
  const { brand, brands } = loaded.data
  const live = status ?? loaded.data.status
  const role = roleIn(session, brandId)
  if (!role) {
    return (
      <div className="page">
        <div className="callout warn" role="alert">
          <b>There is nothing at this address.</b>
        </div>
      </div>
    )
  }
  const asCustomer = role === 'owner' && brand.selfServe && view === 'customer'
  const customerFrame = brand.selfServe && (role !== 'owner' || asCustomer)
  const overdueCount = overdue?.brands.find((b) => b.brandId === brandId)?.count ?? 0
  return (
    <div className="app">
      <SideMenu
        brandId={brandId}
        role={role}
        kind={brand.kind}
        selfServe={brand.selfServe}
        asCustomer={asCustomer}
        counts={{ inbox: live.awaitingApproval ?? 0 }}
        current={pathname}
        picker={
          <BusinessPicker
            currentId={brandId}
            currentName={brand.name}
            brands={openBrands(customerFrame ? brands : switcherBrands(session, brands), brandId)}
            label={session.platformOwner ? 'Brand' : 'Your business'}
            allLabel={
              session.platformOwner ? null : customerFrame ? 'See all your businesses' : 'All businesses'
            }
            actions={
              customerFrame && !session.platformOwner
                ? [{ label: 'Add a business', onChoose: () => router.push('/businesses/new') }]
                : session.platformOwner
                  ? [
                      {
                        label: 'All brands: pause, close, hand over',
                        onChoose: () => router.push('/brands'),
                      },
                      { label: 'Add a customer business', onChoose: () => router.push('/brands/new') },
                      { label: 'Check a website', onChoose: () => router.push('/check-website') },
                    ]
                  : undefined
            }
            onSwitch={(target) =>
              router.push(target ? `/b/${target}` : session.platformOwner ? '/brands' : '/businesses')
            }
          />
        }
        foot={{
          name: session.user.name,
          role:
            role === 'owner'
              ? asCustomer
                ? 'Platform owner, looking as the customer'
                : 'Platform owner'
              : brand.selfServe
                ? 'Customer (self-serve) · your businesses only'
                : (ROLE_WORDS[role] ?? 'Member'),
        }}
        footExtra={
          role === 'owner' && brand.selfServe ? (
            <>
              {asCustomer ? (
                <div className="top-gap">
                  <Link href={`/b/${brandId}/settings`}>Settings</Link>
                  {' · '}
                  <Link href="/brands">All brands</Link>
                </div>
              ) : null}
              <button
                type="button"
                className="btn sm top-gap"
                onClick={() => chooseView(asCustomer ? 'staff' : 'customer')}
              >
                {asCustomer ? 'Switch to staff view' : 'Look as the customer'}
              </button>
            </>
          ) : null
        }
      />
      <div className="col">
        <TopBar
          brandId={brandId}
          brandName={brand.name}
          userName={session.user.name}
          canStop={live.canStop}
          selfServe={customerFrame}
          pageTitle={pageTitleFor(pathname)}
          waiting={live.awaitingApproval ?? 0}
          pages={menuFor(role, brand.kind, brand.selfServe, asCustomer).map((entry) => ({
            label: entry.label,
            href: entry.path(brandId),
          }))}
          onSignOut={() =>
            void signOut().then(
              () => router.push('/sign-in'),
              () => router.push('/sign-in'),
            )
          }
        />
        <StatusBanner
          brandId={brandId}
          brandName={brand.name}
          status={live}
          overdueCount={overdueCount}
          selfServe={customerFrame}
        />
        <FrameContext value={frameValue}>{children}</FrameContext>
      </div>
    </div>
  )
}
