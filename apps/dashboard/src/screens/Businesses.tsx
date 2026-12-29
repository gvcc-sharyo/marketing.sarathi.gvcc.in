'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { accountBusinessesReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { businessState, formatRupees, serviceName } from './customer-words'
import { longDay } from './order/order-words'

type Business = z.infer<typeof accountBusinessesReply>['items'][number]

// Today in India, as the paid months are counted.
const todayInIndia = (): string => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

// The figures above the list: how many, what waits, what the agents' work cost and when a paid month next ends.
function Summary({ items }: { items: Business[] }) {
  const stopped = items.filter((b) => b.stopped).length
  const waiting = items.reduce((sum, b) => sum + b.waitingForYou, 0)
  const costs = items.flatMap((b) => (b.costThisMonth ? [BigInt(b.costThisMonth.inrMicros)] : []))
  const next = items
    .flatMap((b) => (b.paidUntil && b.paidUntil >= todayInIndia() ? [b.paidUntil] : []))
    .sort()[0]
  return (
    <div className="kpi-row">
      <div className="panel">
        <div className="small sub">Businesses</div>
        <div className="v">{items.length}</div>
        <div className="small sub">
          {items.length - stopped} working, {stopped} stopped
        </div>
      </div>
      <div className="panel">
        <div className="small sub">Waiting for you</div>
        <div className="v">{waiting}</div>
      </div>
      {costs.length > 0 ? (
        <div className="panel">
          <div className="small sub">Agent work this month</div>
          <div className="v">{formatRupees(costs.reduce((a, b) => a + b, 0n).toString())}</div>
          <div className="small sub">Included in your fee</div>
        </div>
      ) : null}
      {next ? (
        <div className="panel">
          <div className="small sub">Next paid month ends</div>
          <div className="v">{longDay(next)}</div>
        </div>
      ) : null}
    </div>
  )
}

export function BusinessCard({ business }: { business: Business }) {
  const state = businessState(business.status, business.stopped)
  return (
    <li className="wrap-row">
      <div className="grow">
        <b>
          <Link href={`/b/${business.id}`}>{business.name}</Link>
        </b>
        <div className="muted small">
          {business.services.length > 0 ? business.services.map(serviceName).join(', ') : 'No services yet'}
        </div>
        <div className="muted small">
          {business.waitingForYou > 0 ? (
            <Link href={`/b/${business.id}/inbox`}>{business.waitingForYou} waiting for you</Link>
          ) : (
            'Nothing waiting for you'
          )}
          {business.costThisMonth
            ? ` · Agent work this month ${formatRupees(business.costThisMonth.inrMicros)}, included in your fee`
            : ''}
        </div>
        {business.limitUsed ? (
          <div className="muted small">
            Used {formatRupees(business.limitUsed.usedInrMicros)} of your{' '}
            {formatRupees(String(BigInt(business.limitUsed.limitInr) * 1_000_000n))} limit this month
          </div>
        ) : null}
        {business.paidUntil ? (
          <div className="muted small">
            {business.paidUntil >= todayInIndia() ? 'Paid until' : 'Ended on'} {longDay(business.paidUntil)}
          </div>
        ) : null}
      </div>
      <span className={`tag ${state.kind === 'working' ? 'ok' : state.kind === 'stopped' ? 'danger' : ''}`}>
        {state.label}
      </span>
      <span className="row gap10">
        <Link className="btn sm primary" href={`/b/${business.id}`}>
          Open
        </Link>
        <Link className="btn sm" href={`/b/${business.id}/inbox`}>
          Approvals
        </Link>
      </span>
    </li>
  )
}

// The businesses of one sign-in. With `single` (the front page) a person with one business goes straight to it.
export function Businesses({ single }: { single: boolean }) {
  const router = useRouter()
  const loaded = useLoad(() => api(accountBusinessesReply, 'GET', '/account/businesses'), 'businesses')
  const only =
    single && loaded.state === 'ready' && loaded.data.items.length === 1 ? loaded.data.items[0] : undefined
  useEffect(() => {
    if (only) router.replace(`/b/${only.id}`)
  }, [only, router])

  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="your businesses" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  if (loaded.state === 'loading' || only) return <p className="page muted">Loading…</p>
  const items = loaded.data.items
  // As the core rules: only someone who runs a self-serve business of their own may add another.
  const mayAdd = items.some((b) => b.selfServe && b.role === 'brand_admin')
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Your businesses</h1>
          <p>
            One sign-in for all of them. Each business has its own services, approvals and invoices, so
            nothing mixes.
          </p>
        </div>
        {mayAdd ? (
          <div className="actions">
            <Link className="btn primary" href="/businesses/new">
              Add a business
            </Link>
          </div>
        ) : null}
      </div>
      {items.length === 0 ? (
        <Empty title="You have no businesses yet.">
          Ask the person who invited you for a new invite, or write to us.
        </Empty>
      ) : (
        <>
          <Summary items={items} />
          <div className="panel">
            <ul className="list">
              {items.map((business) => (
                <BusinessCard key={business.id} business={business} />
              ))}
            </ul>
          </div>
          <section className="sec" aria-labelledby="h-many">
            <div className="sec-head">
              <h2 id="h-many">How it works with more than one business</h2>
            </div>
            <ul className="list panel">
              <li>
                <span>
                  <b>Switch</b> with the business name at the top of the menu. Everything on screen is then
                  about that business only.
                </span>
              </li>
              <li>
                <span>
                  <b>People</b> are added per business. Someone added to one never sees another.
                </span>
              </li>
              <li>
                <span>
                  <b>Invoices</b> are per business, each with the GSTIN you enter when you pay.
                </span>
              </li>
              <li>
                <span>
                  <b>Stop all</b> stops the business you are in, not the others.
                </span>
              </li>
            </ul>
          </section>
        </>
      )}
    </main>
  )
}
