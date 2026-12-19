'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { homeReply, servicesReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { roleIn } from '../api/session'
import { formatRupees } from './customer-words'

// What each platform is called to a customer, and how it reads in "Connect ...".
const PLATFORM_SHORT: Record<string, string> = {
  meta: 'Instagram and Facebook',
  google: 'Google',
  linkedin: 'LinkedIn',
  x: 'X',
}
const platformName = (key: string) => PLATFORM_SHORT[key] ?? key

function greetingFor(hour: number): string {
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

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
  const { session } = useShell()
  const loaded = useLoad(() => load(brandId), brandId)
  // The greeting follows the visitor's own clock, so it is set after the page is on screen.
  const [greeting, setGreeting] = useState('Hello')
  useEffect(() => setGreeting(greetingFor(new Date().getHours())), [])
  const hasServices = loaded.state === 'ready' && loaded.data.services.length > 0
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Home</h1>
          <p>
            {greeting}, {firstName(session.user.name)}. Here is what needs you, what the agents are doing, and what AI
            content and ads have cost so far.
          </p>
        </div>
        {roleIn(session, brandId) === 'brand_admin' ? (
          <div className="actions">
            <Link className={hasServices ? 'btn' : 'btn primary'} href={`/b/${brandId}/order`}>
              {hasServices ? 'Order another service' : 'Order a service'}
            </Link>
            <span className="phase">Self-serve</span>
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
            {loaded.data.home.customer ? (
              <div className="panel pad">
                <div className="small sub">Used against your limit</div>
                <div style={{ fontSize: 26, fontWeight: 700 }}>
                  {formatRupees(loaded.data.home.customer.limit?.usedInrMicros ?? '0')}
                </div>
                <div className="small sub">
                  {loaded.data.home.customer.limit
                    ? `of ${formatRupees(`${BigInt(loaded.data.home.customer.limit.limitInr) * 1_000_000n}`)}, for AI content and ads. `
                    : 'You have not ordered AI content or ads, so nothing is charged beyond your fee. '}
                  <Link href={`/b/${brandId}/spending`}>See spending</Link>
                </div>
              </div>
            ) : null}
            {loaded.data.home.waiting ? (
              <div className="panel pad">
                <div className="small sub">Waiting for you</div>
                <div style={{ fontSize: 26, fontWeight: 700 }}>{loaded.data.home.waiting.awaitingApproval}</div>
                <div className="small sub">
                  {loaded.data.home.waiting.awaitingApproval > 0
                    ? `${plural(loaded.data.home.waiting.awaitingApproval, 'post', 'posts')}. `
                    : 'Nothing is waiting. '}
                  <Link href={`/b/${brandId}/inbox`}>Open Approvals</Link>
                </div>
              </div>
            ) : null}
            {loaded.data.home.progress ? (
              <div className="panel pad">
                <div className="small sub">Agents working now</div>
                <div style={{ fontSize: 26, fontWeight: 700 }}>{loaded.data.home.progress.jobs.running}</div>
                <div className="small sub">
                  <Link href={`/b/${brandId}/agents`}>See what each one is doing</Link>
                </div>
              </div>
            ) : null}
          </div>

          <NeedsYou
            brandId={brandId}
            posts={loaded.data.home.waiting?.awaitingApproval ?? 0}
            notConnected={loaded.data.home.customer?.notConnected ?? []}
          />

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
                  const toConnect = (loaded.data.home.customer?.notConnected ?? []).includes(service.key)
                  // A platform with no account given cannot work yet, whatever its stored state.
                  const state = service.paused ? 'paused' : toConnect ? 'setting_up' : service.state
                  return (
                    <article key={service.key} className="panel pad stack">
                      <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
                        <h3 style={{ fontSize: 18 }}>{service.name}</h3>
                        <span className={`tag ${STATE_TAG[state]}`}>{STATE_WORDS[state]}</span>
                      </div>
                      <p className="small sub">
                        {toConnect
                          ? `Connect your ${platformName(service.key)} account to begin.`
                          : state === 'setting_up'
                            ? `${service.plain} It starts working once your questionnaire is done.`
                            : service.plain}
                      </p>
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
                        {toConnect ? (
                          <Link className="btn sm" href={`/b/${brandId}/accounts`}>
                            Connect {platformName(service.key)}
                          </Link>
                        ) : (
                          <Link className="btn sm" href={`/b/${brandId}/agents`}>
                            See what is happening
                          </Link>
                        )}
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

// What needs the customer, one row each: posts to approve, accounts to connect. Money decisions (an estimate, an ad)
// join the list when those exist.
function NeedsYou(props: { brandId: string; posts: number; notConnected: string[] }) {
  if (props.posts === 0 && props.notConnected.length === 0) {
    return (
      <section className="sec" aria-labelledby="h-needs">
        <div className="sec-head">
          <h2 id="h-needs">Needs you</h2>
        </div>
        <Empty title="Nothing needs you right now.">New posts and decisions appear here as soon as they are ready.</Empty>
      </section>
    )
  }
  return (
    <section className="sec" aria-labelledby="h-needs">
      <div className="sec-head">
        <h2 id="h-needs">Needs you</h2>
        <p>Nothing goes out until you approve it</p>
      </div>
      <div className="panel">
        <ul className="list">
          {props.posts > 0 ? (
            <li>
              <div className="row" style={{ width: '100%', gap: 12 }}>
                <span className="tag warn plain">Approve</span>
                <div>
                  <b>{plural(props.posts, 'post is', 'posts are')} waiting for your approval</b>
                  <div className="small sub">Each one has been checked. You see it before it goes out.</div>
                </div>
                <Link className="btn sm primary" style={{ marginLeft: 'auto' }} href={`/b/${props.brandId}/inbox`}>
                  Review
                </Link>
              </div>
            </li>
          ) : null}
          {props.notConnected.map((key) => (
            <li key={key}>
              <div className="row" style={{ width: '100%', gap: 12 }}>
                <span className="tag warn plain">Connect</span>
                <div>
                  <b>Connect your {platformName(key)} account</b>
                  <div className="small sub">We cannot post to {platformName(key)} until you do.</div>
                </div>
                <Link className="btn sm" style={{ marginLeft: 'auto' }} href={`/b/${props.brandId}/accounts`}>
                  Connect
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
