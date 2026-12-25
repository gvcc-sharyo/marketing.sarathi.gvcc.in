'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ApiError, api } from '../api/client'
import { homeReply, servicePauseReply, servicesReply } from '../api/schemas'
import type { z } from 'zod'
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

// "2 Instagram, 1 Facebook": where the posts waiting for approval were planned. Posts no plan slot made are left out.
function channelBreakdown(byChannel: Array<{ channel: string; posts: number }>): string {
  return byChannel
    .filter((w) => w.channel !== '')
    .map((w) => `${w.posts} ${w.channel}`)
    .join(', ')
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
            {greeting}, {firstName(session.user.name)}. Here is what needs you, what the agents are doing, and
            what AI content and ads have cost so far.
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
                <div style={{ fontSize: 26, fontWeight: 700 }}>
                  {loaded.data.home.waiting.awaitingApproval +
                    (loaded.data.home.customer?.decisions.length ?? 0)}
                </div>
                <div className="small sub">
                  {loaded.data.home.waiting.awaitingApproval > 0 ||
                  (loaded.data.home.customer?.decisions.length ?? 0) > 0
                    ? `${[
                        loaded.data.home.waiting.awaitingApproval > 0
                          ? `${plural(loaded.data.home.waiting.awaitingApproval, 'post', 'posts')}${
                              channelBreakdown(loaded.data.home.customer?.waitingByChannel ?? [])
                                ? ` (${channelBreakdown(loaded.data.home.customer?.waitingByChannel ?? [])})`
                                : ''
                            }`
                          : null,
                        (loaded.data.home.customer?.decisions.length ?? 0) > 0
                          ? plural(
                              loaded.data.home.customer?.decisions.length ?? 0,
                              'money decision',
                              'money decisions',
                            )
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' and ')}. `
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
            byChannel={loaded.data.home.customer?.waitingByChannel ?? []}
            decisions={loaded.data.home.customer?.decisions ?? []}
            newIdeas={loaded.data.home.customer?.newIdeas ?? 0}
            questionnaire={loaded.data.home.customer?.questionnaireToFinish ?? false}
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
                {loaded.data.services.map((service) => (
                  <ServiceCard
                    key={service.key}
                    brandId={brandId}
                    service={service}
                    customer={loaded.data.home.customer ?? null}
                    canPause={roleIn(session, brandId) === 'brand_admin'}
                    onChanged={() => void loaded.refresh()}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}
    </main>
  )
}

// What needs the customer, one row each: the questionnaire to finish, posts to approve, money decisions (the price of
// making something, a move of ad cap), ideas the agents wrote, accounts to connect.
function NeedsYou(props: {
  brandId: string
  posts: number
  notConnected: string[]
  byChannel: Array<{ channel: string; posts: number }>
  decisions: CustomerPart['decisions']
  newIdeas: number
  questionnaire: boolean
}) {
  if (
    !props.questionnaire &&
    props.posts === 0 &&
    props.notConnected.length === 0 &&
    props.decisions.length === 0 &&
    props.newIdeas === 0
  ) {
    return (
      <section className="sec" aria-labelledby="h-needs">
        <div className="sec-head">
          <h2 id="h-needs">Needs you</h2>
        </div>
        <Empty title="Nothing needs you right now.">
          New posts and decisions appear here as soon as they are ready.
        </Empty>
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
          {props.questionnaire ? (
            <li>
              <div className="row" style={{ width: '100%', gap: 12 }}>
                <span className="tag warn plain">Answer</span>
                <div>
                  <b>Finish your business questionnaire</b>
                  <div className="small sub">
                    Your agents write from your answers. Ideas and scripts opens once it is done.
                  </div>
                </div>
                <Link
                  className="btn sm primary"
                  style={{ marginLeft: 'auto' }}
                  href={`/b/${props.brandId}/order/questionnaire`}
                >
                  Open the questionnaire
                </Link>
              </div>
            </li>
          ) : null}
          {props.posts > 0 ? (
            <li>
              <div className="row" style={{ width: '100%', gap: 12 }}>
                <span className="tag warn plain">Approve</span>
                <div>
                  <b>{plural(props.posts, 'post is', 'posts are')} waiting for your approval</b>
                  <div className="small sub">
                    {channelBreakdown(props.byChannel) ? `${channelBreakdown(props.byChannel)}. ` : ''}You see
                    each one before it goes out.
                  </div>
                </div>
                <Link
                  className="btn sm primary"
                  style={{ marginLeft: 'auto' }}
                  href={`/b/${props.brandId}/inbox`}
                >
                  Review
                </Link>
              </div>
            </li>
          ) : null}
          {props.decisions.map((d) => (
            <li key={d.id}>
              <div className="row" style={{ width: '100%', gap: 12 }}>
                <span className="tag warn plain">Decide</span>
                <div>
                  <b>{d.title}</b>
                  <div className="small sub">
                    {formatRupees(d.amountInrMicros)}. {d.detail}
                  </div>
                </div>
                <Link
                  className="btn sm primary"
                  style={{ marginLeft: 'auto' }}
                  href={`/b/${props.brandId}/inbox`}
                >
                  Decide
                </Link>
              </div>
            </li>
          ))}
          {props.newIdeas > 0 ? (
            <li>
              <div className="row" style={{ width: '100%', gap: 12 }}>
                <span className="tag info plain">Read</span>
                <div>
                  <b>{plural(props.newIdeas, 'set of ideas', 'sets of ideas')} from your agents to read</b>
                  <div className="small sub">
                    Written for you this week. Nothing is made until you say so.
                  </div>
                </div>
                <Link className="btn sm" style={{ marginLeft: 'auto' }} href={`/b/${props.brandId}/ideas`}>
                  Read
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

type ServiceItem = z.infer<typeof servicesReply>['items'][number]
type CustomerPart = NonNullable<z.infer<typeof homeReply>['customer']>
const SEARCH = ['seo', 'geo', 'aeo']

// The one line that says what a service is doing now, and whether it is waiting for the customer.
function liveLine(service: ServiceItem, customer: CustomerPart | null, toConnect: boolean) {
  const platform = customer?.platforms.find((p) => p.key === service.key)
  if (service.paused) {
    const what = SEARCH.includes(service.key)
      ? 'No new website checks will run'
      : platform
        ? 'No new posts are planned'
        : 'No new work is started'
    return { text: `Paused. ${what} until you start it again.`, waiting: false }
  }
  if (toConnect)
    return { text: `Connect your ${platformName(service.key)} account to begin.`, waiting: false }
  if (service.state === 'setting_up')
    return { text: `${service.plain} It starts working once your questionnaire is done.`, waiting: false }
  if (platform) {
    const parts = [
      platform.posts.waiting > 0
        ? `${plural(platform.posts.waiting, 'post is', 'posts are')} waiting for you`
        : null,
      platform.posts.writing > 0
        ? `${plural(platform.posts.writing, 'post is', 'posts are')} being written`
        : null,
      platform.posts.approved > 0
        ? `${plural(platform.posts.approved, 'post is', 'posts are')} approved`
        : null,
    ].filter((x): x is string => x !== null)
    const text = parts.length > 0 ? `${parts.join(', ')}.` : 'No posts planned yet this week.'
    return { text: text.charAt(0).toUpperCase() + text.slice(1), waiting: platform.posts.waiting > 0 }
  }
  if (SEARCH.includes(service.key) && customer) {
    const r = customer.report
    if (!r) return { text: 'Your first website report has not run yet.', waiting: false }
    if (r.state === 'making') return { text: 'Your website report is being made.', waiting: false }
    if (r.state === 'failed') return { text: 'The last website report could not finish.', waiting: false }
    return {
      text:
        r.findings === null
          ? 'Your website report is ready.'
          : `Website report ready: ${plural(r.findings, 'finding', 'findings')}.`,
      waiting: false,
    }
  }
  return { text: service.plain, waiting: false }
}

function ServiceCard(props: {
  brandId: string
  service: ServiceItem
  customer: CustomerPart | null
  canPause: boolean
  onChanged: () => void
}) {
  const { service, customer, brandId } = props
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toConnect = (customer?.notConnected ?? []).includes(service.key)
  const { text, waiting } = liveLine(service, customer, toConnect)
  const state = service.paused ? 'paused' : toConnect ? 'setting_up' : service.state
  const platform = customer?.platforms.find((p) => p.key === service.key)
  const pausable = service.key !== 'content' && props.canPause

  const change = async (action: 'pause' | 'resume') => {
    setBusy(true)
    setError(null)
    try {
      await api(servicePauseReply, 'POST', `/brands/${brandId}/services/${service.key}/${action}`, {})
      setAsking(false)
      props.onChanged()
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'wrong_state'
          ? e.message
          : `Could not ${action} ${service.name}. Try again.`,
      )
    }
    setBusy(false)
  }

  return (
    <article className="panel pad stack">
      <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
        <h3 style={{ fontSize: 18 }}>{service.name}</h3>
        {waiting && state === 'working' ? (
          <span className="tag warn">Waiting for you</span>
        ) : (
          <span className={`tag ${STATE_TAG[state]}`}>{STATE_WORDS[state]}</span>
        )}
      </div>
      <p className="small sub">{text}</p>
      <div>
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
        {platform?.ads ? (
          <>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
              <span className="small sub">Ads, paid by you to {platformName(service.key)}</span>
              <span className="small">
                <b>{formatRupees(platform.ads.usedInrMicros)}</b> of{' '}
                {formatRupees(`${BigInt(platform.ads.capInr) * 1_000_000n}`)} monthly cap
              </span>
            </div>
            <div
              className="meter"
              role="img"
              aria-label={`${formatRupees(platform.ads.usedInrMicros)} of ${formatRupees(`${BigInt(platform.ads.capInr) * 1_000_000n}`)}`}
            >
              <i
                style={{
                  width: `${platform.ads.capInr > 0 ? Math.min(100, Number((BigInt(platform.ads.usedInrMicros) * 100n) / (BigInt(platform.ads.capInr) * 1_000_000n))) : 0}%`,
                }}
              />
            </div>
          </>
        ) : null}
      </div>
      {asking ? (
        <div className="proposal">
          <b>Pause {service.name}?</b> No new work is started for it. What you have already paid for stays as
          it is, and you can start it again any time.
          <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
            <button
              className="btn sm primary"
              type="button"
              disabled={busy}
              onClick={() => void change('pause')}
            >
              Pause {service.name}
            </button>
            <button className="btn sm" type="button" disabled={busy} onClick={() => setAsking(false)}>
              Keep it working
            </button>
          </div>
        </div>
      ) : (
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
          {pausable && service.paused ? (
            <button
              className="btn sm primary"
              type="button"
              disabled={busy}
              onClick={() => void change('resume')}
            >
              Start again
            </button>
          ) : null}
          {pausable && !service.paused && service.state === 'working' && !toConnect ? (
            <button className="btn sm ghost" type="button" onClick={() => setAsking(true)}>
              Pause
            </button>
          ) : null}
        </div>
      )}
      {error ? (
        <p className="errtext" role="alert">
          {error}
        </p>
      ) : null}
    </article>
  )
}
