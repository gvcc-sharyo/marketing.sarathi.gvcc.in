'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { z } from 'zod'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import {
  brandChangedReply,
  brandsReply,
  homeReply,
  noContent,
  overdueAllReply,
  prospectsReply,
  statusReply,
} from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { formatCost, formatTime, waitedFor, words } from './format'
import { failureWords } from './onboarding-words'
import type { Home } from './HomeBlocks'

export interface BrandRow {
  brand: { id: string; name: string; slug: string; status: string }
  // Null when this brand's figures could not be read; the other brands still show.
  home: Home | null
  // Null when the brand's status could not be read.
  shadowMode: boolean | null
  // Items past their approval time.
  overdue: number
}

function figures(home: Home, now: number): string {
  const out: string[] = []
  if (home.results) {
    if (home.results.runsThisMonth === 0) out.push('No runs this month')
    else {
      const cost = formatCost(home.results.costThisMonth)
      out.push(
        `${home.results.runsThisMonth} ${home.results.runsThisMonth === 1 ? 'run' : 'runs'} this month`,
      )
      out.push(`${cost.inr} (${cost.usd})`)
    }
  }
  if (home.waiting?.oldestWaitingSince) {
    out.push(`oldest waiting ${waitedFor(home.waiting.oldestWaitingSince, now)}`)
  }
  return out.join(' · ')
}

// Every brand the person can open, one row each as in the design: its state, the items waiting, the overdue ones,
// shadow mode, the open alerts, and Open (the platform owner sees them all).
export function AllBrandsList({
  rows,
  now,
  actions,
}: {
  rows: BrandRow[]
  now: number
  // Under a row: what the platform owner may do with that business (close, reopen, hand over).
  actions?: (brand: BrandRow['brand']) => ReactNode
}) {
  return (
    <div className="panel">
      {rows.map(({ brand, home, shadowMode, overdue }) => (
        <div key={brand.id} className="brandrow">
          <div>
            <b className="brandrow-name">{brand.name}</b>
            <span className={`tag ${brand.status === 'active' ? 'ok' : 'info'} brandrow-tag`}>
              {words(brand.status)}
            </span>
            <div className="muted small">
              {home ? figures(home, now) : 'Could not load the figures for this brand.'}
            </div>
          </div>
          <div>
            <div className="k">Items waiting</div>
            <div className="v">{home?.waiting ? home.waiting.awaitingApproval : '–'}</div>
          </div>
          <div>
            <div className="k">Overdue</div>
            <div className={overdue > 0 ? 'v late' : 'v'}>{overdue}</div>
          </div>
          <div>
            <div className="k">Shadow mode</div>
            <div className="v">{shadowMode === null ? '–' : shadowMode ? 'On' : 'Off'}</div>
          </div>
          <div>
            <div className="k">Alerts</div>
            <div className="v">{home ? home.problems.openAlerts : '–'}</div>
          </div>
          <Link className={`btn ${brand.status === 'active' ? 'primary' : ''}`} href={`/b/${brand.id}`}>
            Open
          </Link>
          {actions ? actions(brand) : null}
        </div>
      ))}
    </div>
  )
}

// What the platform owner may do with one business: close it when it is not active, open a closed one again, or hand
// it to another person. Each asks once, in the row, before it changes anything.
export function BrandActions({
  brand,
  onChanged,
}: {
  brand: BrandRow['brand']
  onChanged: () => Promise<void>
}) {
  const [mode, setMode] = useState<'closing' | 'handing' | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const run = async (path: string, body: object | undefined, done: string) => {
    setBusy(true)
    setMessage(null)
    try {
      await api(brandChangedReply, 'POST', `/brands/${brand.id}/${path}`, body)
      setMode(null)
      setEmail('')
      await onChanged()
      setMessage(done)
    } catch (error) {
      setMessage(failureWords(error, 'That did not work. Try again.'))
    } finally {
      setBusy(false)
    }
  }
  const closed = brand.status === 'closed'
  return (
    <div className="brandrow-actions">
      {mode === null ? (
        <div className="row wrap gap10">
          {closed ? (
            <button
              className="btn sm"
              type="button"
              disabled={busy}
              aria-label={`Open ${brand.name} again`}
              onClick={() => void run('reopen', undefined, 'Opened again, paused.')}
            >
              Open again
            </button>
          ) : (
            <>
              {brand.status === 'active' || brand.status === 'onboarding' ? (
                <button
                  className="btn sm"
                  type="button"
                  disabled={busy}
                  aria-label={`Pause ${brand.name}`}
                  onClick={() => void run('pause', undefined, 'Paused. Planning and new work stop.')}
                >
                  Pause
                </button>
              ) : null}
              {brand.status === 'paused' || brand.status === 'onboarding' ? (
                <button
                  className="btn sm"
                  type="button"
                  disabled={busy}
                  aria-label={`Make ${brand.name} active`}
                  onClick={() => void run('activate', undefined, 'Active.')}
                >
                  Make active
                </button>
              ) : null}
              {/* The two that take a business away sit one step further, so they are not pressed by mistake. */}
              <details>
                <summary className="btn ghost sm" aria-label={`More for ${brand.name}`}>
                  More
                </summary>
                <div className="row wrap gap10 top-gap">
                  {brand.status !== 'active' ? (
                    <button
                      className="btn sm"
                      type="button"
                      aria-label={`Close ${brand.name}`}
                      onClick={() => setMode('closing')}
                    >
                      Close
                    </button>
                  ) : null}
                  <button
                    className="btn sm"
                    type="button"
                    aria-label={`Hand ${brand.name} to another person`}
                    onClick={() => setMode('handing')}
                  >
                    Hand over
                  </button>
                </div>
              </details>
            </>
          )}
        </div>
      ) : null}
      {mode === 'closing' ? (
        <div className="callout" role="group" aria-label={`Close ${brand.name}`}>
          <p>
            Close <b>{brand.name}</b>? It leaves this list. Its orders, invoices and history are kept, and you
            can open it again.
          </p>
          <div className="row wrap gap10">
            <button
              className="btn sm primary"
              type="button"
              disabled={busy}
              onClick={() => void run('close', undefined, 'Closed.')}
            >
              Yes, close it
            </button>
            <button className="btn sm" type="button" onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {mode === 'handing' ? (
        <div className="callout" role="group" aria-label={`Hand over ${brand.name}`}>
          <label htmlFor={`hand-${brand.id}`}>
            Email of the person who should have <b>{brand.name}</b>
          </label>
          <p className="small sub">
            They must already have an account. They become the business admin and everyone else loses access.
            Orders and content stay with the business.
          </p>
          <div className="row wrap gap10">
            <input
              className="input"
              id={`hand-${brand.id}`}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button
              className="btn sm primary"
              type="button"
              disabled={busy || email.trim() === ''}
              onClick={() => void run('hand-over', { email: email.trim() }, 'Handed over.')}
            >
              Hand over
            </button>
            <button className="btn sm" type="button" onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {message ? (
        <p className="small sub" role="status">
          {message}
        </p>
      ) : null}
    </div>
  )
}

async function loadRows(): Promise<BrandRow[]> {
  const { brands } = await api(brandsReply, 'GET', '/brands')
  const [homes, statuses, overdue] = await Promise.all([
    Promise.allSettled(brands.map((brand) => api(homeReply, 'GET', `/brands/${brand.id}/home`))),
    Promise.allSettled(brands.map((brand) => api(statusReply, 'GET', `/brands/${brand.id}/status`))),
    api(overdueAllReply, 'GET', '/overdue').catch(() => null),
  ])
  return brands.map((brand, i) => {
    const home = homes[i]
    const status = statuses[i]
    return {
      brand: { id: brand.id, name: brand.name, slug: brand.slug, status: brand.status },
      home: home?.status === 'fulfilled' ? home.value : null,
      shadowMode: status?.status === 'fulfilled' ? status.value.shadowMode : null,
      overdue: overdue?.brands.find((b) => b.brandId === brand.id)?.count ?? 0,
    }
  })
}

type Prospect = z.infer<typeof prospectsReply>['prospects'][number]

function ProspectRow({ p, onClose, busy }: { p: Prospect; onClose?: () => void; busy: boolean }) {
  return (
    <li className="wrap-row">
      <div className="grow">
        <b>
          <Link href={`/b/${p.brandId}/reports`}>{p.name}</Link>
        </b>
        <div className="muted small onb-wrap">
          {p.siteUrl ?? 'No report yet'}
          {p.latestScore !== null ? ` · Score ${p.latestScore}` : ''}
          {p.latestAt ? ` · ${formatTime(p.latestAt)}` : ''}
        </div>
      </div>
      {onClose ? (
        <button
          className="btn sm"
          type="button"
          disabled={busy}
          aria-label={`Close ${p.name}`}
          onClick={onClose}
        >
          Close
        </button>
      ) : (
        <span className="tag plain">Closed</span>
      )}
    </li>
  )
}

// The businesses checked before they buy: open ones first, closed ones in a collapsed group. They are not brands
// of the list above, so they never reach the tiles or the brand switcher.
export function ProspectsList({
  prospects,
  onClose,
  busy,
}: {
  prospects: Prospect[]
  onClose: (id: string) => void
  busy: boolean
}) {
  const open = prospects.filter((p) => p.state === 'open')
  const closed = prospects.filter((p) => p.state === 'closed')
  return (
    <section className="stack">
      <h2>Prospects</h2>
      {open.length === 0 ? (
        <p className="muted">No prospect yet. Use Check a website to add one.</p>
      ) : (
        <div className="panel">
          <ul className="list">
            {open.map((p) => (
              <ProspectRow key={p.brandId} p={p} busy={busy} onClose={() => onClose(p.brandId)} />
            ))}
          </ul>
        </div>
      )}
      {closed.length > 0 ? (
        <details>
          <summary>Closed ({closed.length})</summary>
          <div className="panel">
            <ul className="list">
              {closed.map((p) => (
                <ProspectRow key={p.brandId} p={p} busy={busy} />
              ))}
            </ul>
          </div>
        </details>
      ) : null}
    </section>
  )
}

async function loadProspects(owner: boolean): Promise<Prospect[]> {
  if (!owner) return []
  return (await api(prospectsReply, 'GET', '/prospects')).prospects
}

// The front page and /brands. With `single` set, someone who belongs to exactly one brand (and is not the
// platform owner) goes straight to that brand's Home instead of a list of one.
export function AllBrandsScreen({ single }: { single: boolean }) {
  const router = useRouter()
  const { session } = useShell()
  const loaded = useLoad(loadRows, 'brands')
  const prospects = useLoad(() => loadProspects(session.platformOwner), `prospects-${session.platformOwner}`)
  const [showClosed, setShowClosed] = useState(false)
  const [find, setFind] = useState('')
  const [closing, setClosing] = useState(false)
  const [closeError, setCloseError] = useState<string | null>(null)
  const close = async (id: string) => {
    setClosing(true)
    setCloseError(null)
    try {
      await api(noContent, 'POST', `/brands/${id}/prospect/close`)
      await prospects.refresh()
    } catch (error) {
      setCloseError(failureWords(error, 'The prospect could not be closed. Try again.'))
    } finally {
      setClosing(false)
    }
  }
  const only =
    single && !session.platformOwner && loaded.state === 'ready' && loaded.data.length === 1
      ? loaded.data[0]
      : undefined
  useEffect(() => {
    if (only) router.replace(`/b/${only.brand.id}`)
  }, [only, router])

  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="your brands" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  if (loaded.state === 'loading' || only) return <p className="page muted">Loading…</p>
  const wanted = find.trim().toLowerCase()
  const shown = loaded.data.filter(
    (r) =>
      (showClosed || r.brand.status !== 'closed') &&
      (r.brand.name.toLowerCase().includes(wanted) || r.brand.slug.includes(wanted)),
  )
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>All brands</h1>
          <p>Every brand on the platform. Only the platform owner sees this list.</p>
        </div>
        {session.platformOwner ? (
          <div className="row wrap">
            <Link className="btn" href="/brands/new">
              Add a customer business
            </Link>
            <Link className="btn primary" href="/check-website">
              Check a website
            </Link>
          </div>
        ) : null}
      </div>
      {loaded.data.length === 0 ? (
        <Empty title="No brand yet">
          {session.platformOwner ? 'No brand has been created yet.' : 'You are not a member of any brand.'}
        </Empty>
      ) : (
        <>
          {loaded.data.length > 1 ? (
            <p className="row wrap gap10">
              <label htmlFor="brand-find">Find a business</label>
              <input
                className="input"
                id="brand-find"
                type="search"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
            </p>
          ) : null}
          {shown.length === 0 && wanted ? <p className="muted">No business matches that name.</p> : null}
          <AllBrandsList
            rows={shown}
            now={Date.now()}
            actions={
              session.platformOwner
                ? (brand) => (
                    <BrandActions brand={brand} onChanged={async () => void (await loaded.refresh())} />
                  )
                : undefined
            }
          />
          {session.platformOwner && loaded.data.some((r) => r.brand.status === 'closed') ? (
            <label className="row gap10 top-gap">
              <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
              <span>
                Show closed businesses ({loaded.data.filter((r) => r.brand.status === 'closed').length})
              </span>
            </label>
          ) : null}
        </>
      )}
      {session.platformOwner && prospects.state === 'ready' ? (
        <>
          {closeError ? (
            <p className="errtext" role="alert">
              {closeError}
            </p>
          ) : null}
          <ProspectsList prospects={prospects.data} busy={closing} onClose={(id) => void close(id)} />
        </>
      ) : null}
    </main>
  )
}
