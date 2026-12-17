'use client'
import Link from 'next/link'
import { api } from '../api/client'
import { homeReply, servicesReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { formatRupees } from './customer-words'
import { TodayBlock } from './Today'

const STATE_WORDS = {
  working: 'Working',
  setting_up: 'Setting up',
  paused: 'Paused',
  ended: 'Ended',
} as const

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name
}

const load = async (brandId: string) => {
  const [home, services] = await Promise.all([
    api(homeReply, 'GET', `/brands/${brandId}/home`),
    api(servicesReply, 'GET', `/brands/${brandId}/services`),
  ])
  return { home, services: services.items }
}

// A self-serve customer's Home: what needs them first, then each service they bought and its state.
export function CustomerHome({ brandId }: { brandId: string }) {
  const { session, reload } = useShell()
  const loaded = useLoad(() => load(brandId), brandId)
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Home</h1>
          <p>Hello, {firstName(session.user.name)}. Here is what needs you and what your agents are doing.</p>
        </div>
      </div>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="your home screen" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' ? (
        <>
          <section className="tiles" aria-label="At a glance">
            {loaded.data.home.waiting ? (
              <div className="tile">
                <span className="muted small">Waiting for you</span>
                <b className="big">{loaded.data.home.waiting.awaitingApproval}</b>
                <Link href={`/b/${brandId}/inbox`}>Open approvals</Link>
              </div>
            ) : null}
            {loaded.data.home.progress ? (
              <div className="tile">
                <span className="muted small">Agents working now</span>
                <b className="big">{loaded.data.home.progress.jobs.running}</b>
                <Link href={`/b/${brandId}/agents`}>See what each one is doing</Link>
              </div>
            ) : null}
            {loaded.data.home.results ? (
              <div className="tile">
                <span className="muted small">Agent work this month</span>
                <b className="big">{formatRupees(loaded.data.home.results.costThisMonth.inrMicros)}</b>
                <span className="muted small">included in your fee</span>
              </div>
            ) : null}
          </section>

          {loaded.data.home.waiting && loaded.data.home.waiting.awaitingApproval > 0 ? (
            <section className="sec" aria-labelledby="h-needs">
              <div className="sec-head">
                <h2 id="h-needs">Needs you</h2>
                <p>Nothing goes out until you approve it.</p>
              </div>
              <TodayBlock brandId={brandId} isOwner={false} canApprove onDecided={() => void reload()} />
            </section>
          ) : null}

          <section className="sec" aria-labelledby="h-services">
            <div className="sec-head">
              <h2 id="h-services">Your services</h2>
            </div>
            {loaded.data.services.length === 0 ? (
              <Empty title="No services yet.">
                When you order a service it appears here, with what its agents are doing.
              </Empty>
            ) : (
              <div className="panel">
                <ul className="list">
                  {loaded.data.services.map((service) => {
                    const state = service.paused ? 'paused' : service.state
                    return (
                      <li key={service.key} className="wrap-row">
                        <div className="grow">
                          <b>{service.name}</b>
                          <div className="muted small">{service.plain}</div>
                          {service.periodStart && service.periodEnd ? (
                            <div className="muted small">
                              {service.monthlyFeeInrMicros
                                ? `Monthly fee ${formatRupees(service.monthlyFeeInrMicros)}, `
                                : ''}
                              {service.periodStart} to {service.periodEnd}
                            </div>
                          ) : null}
                        </div>
                        <span
                          className={`tag ${state === 'working' ? 'ok' : state === 'paused' ? 'danger' : ''}`}
                        >
                          {STATE_WORDS[state]}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </section>
        </>
      ) : null}
    </main>
  )
}
