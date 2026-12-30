'use client'
import Link from 'next/link'
import { api } from '../api/client'
import { servicesReply } from '../api/schemas'
import { roleIn } from '../api/session'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { SessionSupportContact } from '../frame/SupportContact'
import { AccountBusiness } from './AccountBusiness'
import { AccountInvoices } from './AccountInvoices'
import { formatRupees } from './customer-words'
import { longDay } from './order/order-words'
import { DATA_KEPT_DAYS, EACH_MONTH_PAID } from './stopping-words'
import { POSTS_ONLY } from './order/order-words'

// A customer's account: who is signed in, what the services cost each month, and where people, stopping and
// their data are handled, and the tax invoices of every payment.
export function Account({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const role = roleIn(session, brandId)
  const mayUse = role === 'brand_admin' || role === 'owner'
  const loaded = useLoad(
    () => (mayUse ? api(servicesReply, 'GET', `/brands/${brandId}/services`) : Promise.resolve(null)),
    `${brandId}:${mayUse}`,
  )
  if (!mayUse) {
    return (
      <main id="content" className="page">
        <Empty title="Only the person who manages this business can see the account." />
      </main>
    )
  }
  const items = loaded.state === 'ready' && loaded.data ? loaded.data.items : []
  const credit = loaded.state === 'ready' && loaded.data ? loaded.data.aiCreditInrMicros : null
  // AI credit is not a month of a service: it has its own line, with what is left and no paid-until date.
  const listed = credit === null ? items : items.filter((s) => s.key !== 'content')
  const total = items.reduce((sum, s) => sum + BigInt(s.monthlyFeeInrMicros ?? '0'), 0n)
  // Today in India, as the paid months are counted.
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
  const ended = (periodEnd: string | null): boolean => periodEnd !== null && periodEnd < today
  // A paid month runs up to and including periodEnd: the next payment is due the day after, as Checkout says.
  const lastPaidDay = items
    .flatMap((s) => (s.state !== 'ended' && s.periodEnd && !ended(s.periodEnd) ? [s.periodEnd] : []))
    .sort()[0]
  const nextDue = lastPaidDay
    ? new Date(Date.parse(`${lastPaidDay}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    : null
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Account</h1>
          <p>Who is signed in, what you pay each month, and how to stop or take your data.</p>
        </div>
      </div>

      <section className="sec" aria-labelledby="h-you">
        <div className="sec-head">
          <h2 id="h-you">You</h2>
        </div>
        <dl className="kv">
          <dt>Name</dt>
          <dd>{session.user.name}</dd>
          <dt>Email</dt>
          <dd>{session.user.email}</dd>
          <dt>Security</dt>
          <dd>{session.twoFactorEnabled ? 'Second sign-in step is on' : 'Second sign-in step is off'}</dd>
        </dl>
      </section>

      <section className="sec" aria-labelledby="h-services">
        <div className="sec-head">
          <h2 id="h-services">Your services</h2>
        </div>
        {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
        {loaded.state === 'error' ? (
          <LoadError what="your services" error={loaded.error} onRetry={loaded.retry} />
        ) : null}
        {loaded.state === 'ready' && items.length === 0 ? (
          <Empty title="No services yet.">
            When you order a service it appears here with its monthly fee.
          </Empty>
        ) : null}
        {items.length > 0 ? (
          <div className="panel">
            <ul className="list">
              {listed.map((s) => (
                <li key={s.key} className="wrap-row">
                  <div className="grow">
                    <b>{s.name}</b>
                    {/* Paid ads are not on sale: a platform is described as the posts it buys. */}
                    <div className="muted small">{POSTS_ONLY[s.key]?.includes ?? s.plain}</div>
                    {s.periodEnd ? (
                      <div className="small">
                        {ended(s.periodEnd) ? 'Ended on' : 'Paid until'} {longDay(s.periodEnd)}
                      </div>
                    ) : null}
                  </div>
                  <span>{s.monthlyFeeInrMicros ? formatRupees(s.monthlyFeeInrMicros) : '—'}</span>
                </li>
              ))}
            </ul>
            {total > 0n ? <p className="small pad">Monthly total {formatRupees(total.toString())}</p> : null}
          </div>
        ) : null}
        {credit !== null ? (
          <p className="top-gap">
            {formatRupees(credit)} of AI credit left.{' '}
            {/* A full page load, so that the payment form is allowed there (proxy.ts). */}
            <a href={`/b/${brandId}/spending/top-up`}>Top up AI credit</a>
          </p>
        ) : null}
        {items.length > 0 ? (
          <p className="top-gap">
            {nextDue ? `Your next payment is due on ${longDay(nextDue)}. ` : null}
            <Link href={`/b/${brandId}/order`}>Change services</Link>
          </p>
        ) : null}
        {items.some((s) => s.periodEnd) ? (
          <p className="small muted">
            {EACH_MONTH_PAID} We email you three days before your paid month ends.
            {items.some((s) => ended(s.periodEnd)) ? (
              <>
                {' '}
                <Link href={`/b/${brandId}/order`}>Order again</Link>
              </>
            ) : null}
          </p>
        ) : null}
      </section>

      <AccountInvoices brandId={brandId} />

      <AccountBusiness brandId={brandId} />

      <section className="sec" aria-labelledby="h-people">
        <div className="sec-head">
          <h2 id="h-people">People</h2>
        </div>
        <p>
          Add someone who approves posts for you, or someone who only views.{' '}
          <Link href={`/b/${brandId}/settings/users`}>Manage people</Link>
        </p>
      </section>

      <section className="sec" aria-labelledby="h-stop">
        <div className="sec-head">
          <h2 id="h-stop">Stopping and your data</h2>
        </div>
        <p>
          <Link href={`/b/${brandId}/agents#stop`}>Stop everything</Link> halts all work and publishing at
          once. Your plan and your data are kept.
        </p>
        <p className="muted">
          Download your data or close your account: ask us and it is done on request. After you stop, your
          data is kept for {DATA_KEPT_DAYS} days, then deleted.
        </p>
      </section>

      <section className="sec" aria-labelledby="h-person">
        <div className="sec-head">
          <h2 id="h-person">Talk to a person</h2>
        </div>
        <p>
          <SessionSupportContact />
        </p>
      </section>
    </main>
  )
}
