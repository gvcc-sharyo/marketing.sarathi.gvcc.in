'use client'
import Link from 'next/link'
import { api } from '../api/client'
import { homeReply, servicesReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { roleIn } from '../api/session'
import { formatRupees } from './customer-words'
import { TodayBlock } from './Today'

const STATE_WORDS = {
  working: 'Working',
  setting_up: 'Setting up',
  paused: 'Paused',
  ended: 'Ended',
} as const

const STATE_TAG = { working: 'info', setting_up: 'plain', paused: 'warn', ended: 'plain' } as const

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 2026-12-17 as 17 Dec; anything else as it came.
function shortDay(iso: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})/.exec(iso)
  const month = match ? MONTHS[Number(match[1]) - 1] : undefined
  return match && month ? `${Number(match[2])} ${month}` : iso
}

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
        {roleIn(session, brandId) === 'brand_admin' ? (
          <div className="actions">
            <Link className="btn primary" href={`/b/${brandId}/order`}>
              Order a service
            </Link>
          </div>
        ) : null}
      </div>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="your home screen" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' ? (
        <>
          <div className="grid3" style={{ marginBottom: 22 }}>
            {loaded.data.home.waiting ? (
              <div className="panel pad">
                <div className="small sub">Waiting for you</div>
                <div>{loaded.data.home.waiting.awaitingApproval}</div>
                <div className="small sub">
                  <Link href={`/b/${brandId}/inbox`}>Open approvals</Link>
                </div>
              </div>
            ) : null}
            {loaded.data.home.progress ? (
              <div className="panel pad">
                <div className="small sub">Agents working now</div>
                <div>{loaded.data.home.progress.jobs.running}</div>
                <div className="small sub">
                  <Link href={`/b/${brandId}/agents`}>See what each one is doing</Link>
                </div>
              </div>
            ) : null}
            {loaded.data.home.results ? (
              <div className="panel pad">
                <div className="small sub">Agent work this month</div>
                <div>{formatRupees(loaded.data.home.results.costThisMonth.inrMicros)}</div>
                <div className="small sub">Included in your fee</div>
              </div>
            ) : null}
          </div>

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
              <div className="grid2">
                {loaded.data.services.map((service) => {
                  const state = service.paused ? 'paused' : service.state
                  return (
                    <article key={service.key} className="panel pad stack">
                      <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
                        <h3 style={{ fontSize: 18 }}>{service.name}</h3>
                        <span className={`tag ${STATE_TAG[state]}`}>{STATE_WORDS[state]}</span>
                      </div>
                      <p className="small sub">{service.plain}</p>
                      {service.periodStart && service.periodEnd ? (
                        <div className="row" style={{ justifyContent: 'space-between' }}>
                          <span className="small sub">Monthly fee</span>
                          <span className="small">
                            {service.monthlyFeeInrMicros ? (
                              <>
                                <b>{formatRupees(service.monthlyFeeInrMicros)}</b> paid for{' '}
                              </>
                            ) : null}
                            {shortDay(service.periodStart)} to {shortDay(service.periodEnd)}
                          </span>
                        </div>
                      ) : null}
                      <div className="row wrap" style={{ gap: 8 }}>
                        <Link className="btn sm" href={`/b/${brandId}/agents`}>
                          See what is happening
                        </Link>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </>
      ) : null}
    </main>
  )
}
