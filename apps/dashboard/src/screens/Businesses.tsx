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

type Business = z.infer<typeof accountBusinessesReply>['items'][number]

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
      </div>
      <span className={`tag ${state.kind === 'working' ? 'ok' : state.kind === 'stopped' ? 'danger' : ''}`}>
        {state.label}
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
  const waiting = items.reduce((sum, b) => sum + b.waitingForYou, 0)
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
      </div>
      {items.length === 0 ? (
        <Empty title="You have no businesses yet.">
          Ask the person who invited you for a new invite, or write to us.
        </Empty>
      ) : (
        <>
          <p className="muted">
            {items.length} {items.length === 1 ? 'business' : 'businesses'} · {waiting} waiting for you
          </p>
          <div className="panel">
            <ul className="list">
              {items.map((business) => (
                <BusinessCard key={business.id} business={business} />
              ))}
            </ul>
          </div>
        </>
      )}
    </main>
  )
}
