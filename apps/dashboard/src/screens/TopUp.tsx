'use client'
import Link from 'next/link'
import { useState } from 'react'
import type { z } from 'zod'
import { api } from '../api/client'
import { creditReply, orderCreatedReply } from '../api/schemas'
import { roleIn } from '../api/session'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { formatRupees } from './customer-words'
import { failureWords } from './onboarding-words'
import { BillingFields } from './order/BillingFields'
import { billingBody, billingProblem, emptyBilling, splitTax, type BillingDraft } from './order/gst'
import { PAID_NOT_CONFIRMED, PaidNotConfirmed, takePayment } from './order/take-payment'
import { CREDIT_HELP, TOP_UP } from './spending-words'
import { PHOTO_PRICE_INR, aboutPictures, addedLine, monthLimitLine, waitingLine } from './top-up-words'

type Info = z.infer<typeof creditReply>

const rupees = (n: number) => formatRupees(String(BigInt(n) * 1_000_000n))

const billingOf = (saved: Info['billing']): BillingDraft =>
  saved
    ? {
        stateCode: saved.stateCode,
        gstin: saved.gstin ?? '',
        legalName: saved.legalName ?? '',
        address: saved.address ?? '',
        sez: saved.sez,
      }
    : emptyBilling()

// Top up AI credit (docs/mockups/c-topup.html): one of the offered amounts, paid once. The server prices the order.
export function TopUp({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const role = roleIn(session, brandId)
  const mayUse = role === 'brand_admin' || role === 'owner'
  const loaded = useLoad(
    () => (mayUse ? api(creditReply, 'GET', `/brands/${brandId}/credit`) : Promise.resolve(null)),
    `${brandId}:${mayUse}`,
  )
  const [added, setAdded] = useState<number | null>(null)
  // Money taken but not yet confirmed: the form goes, so it cannot be paid twice.
  const [unconfirmed, setUnconfirmed] = useState(false)
  if (!mayUse) {
    return (
      <main id="content" className="page">
        <Empty title="Only the person who manages this business can top up." />
      </main>
    )
  }
  return (
    <main id="content" className="page">
      <p className="small sub">
        <Link href={`/b/${brandId}/spending`}>Spending</Link> / {TOP_UP}
      </p>
      <div className="page-head">
        <div>
          <h1>{TOP_UP}</h1>
          <p>{CREDIT_HELP} It is a one-time payment: it never renews by itself.</p>
        </div>
      </div>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="your AI credit" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' && loaded.data ? (
        <>
          {added !== null ? (
            <div className="callout" role="status">
              <b>{addedLine(rupees(added))}</b> Your invoice is on{' '}
              <Link href={`/b/${brandId}/spending`}>Spending</Link>.
            </div>
          ) : null}
          {unconfirmed ? (
            <div className="callout" role="status">
              {PAID_NOT_CONFIRMED} <Link href={`/b/${brandId}/spending`}>See your balance on Spending</Link>.
            </div>
          ) : null}
          {loaded.data.credit ? <CreditNow data={loaded.data} /> : null}
          {loaded.data.canTopUp ? (
            added === null && !unconfirmed ? (
              <PayForm
                brandId={brandId}
                data={loaded.data}
                payer={{ name: session.user.name, email: session.user.email }}
                onPaid={(amount) => {
                  setAdded(amount)
                  void loaded.refresh()
                }}
                onUnconfirmed={() => setUnconfirmed(true)}
              />
            ) : null
          ) : (
            <div className="callout top-gap-l">
              Order a service first. You can top up after that.{' '}
              <Link href={`/b/${brandId}/order`}>Order a service</Link>
            </div>
          )}
        </>
      ) : null}
    </main>
  )
}

function CreditNow({ data }: { data: Info }) {
  return (
    <section className="panel pad top-gap-l" aria-labelledby="h-now">
      <h2 id="h-now" className="head-18">
        Your credit now
      </h2>
      <p>
        <b>{formatRupees(data.credit!.balanceInrMicros)} left</b>
      </p>
      {data.waiting.count > 0 ? (
        <p className="muted small">{waitingLine(data.waiting.count, formatRupees(data.waiting.inrMicros))}</p>
      ) : null}
    </section>
  )
}

function PayForm({
  brandId,
  data,
  payer,
  onPaid,
  onUnconfirmed,
}: {
  brandId: string
  data: Info
  payer: { name: string; email: string }
  onPaid: (amountInr: number) => void
  onUnconfirmed: () => void
}) {
  const [amount, setAmount] = useState(data.amountsInr[0]!)
  const [billing, setBilling] = useState(() => billingOf(data.billing))
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const subtotal = BigInt(amount) * 1_000_000n
  // Whole paise, as the server rounds it (payments/pricing.ts).
  const gst = ((subtotal * BigInt(data.gstPercent) + 500_000n) / 1_000_000n) * 10_000n
  const total = formatRupees(String(subtotal + gst))
  const wrong = billingProblem(billing, data.states)
  const split =
    billing.stateCode && data.sellerStateCode
      ? splitTax(gst, data.sellerStateCode, billing.stateCode, billing.sez)
      : null
  const half = data.gstPercent / 2
  const stand = data.payments === 'stand_in'

  const pay = async () => {
    setBusy(true)
    setError(null)
    try {
      const made = await api(orderCreatedReply, 'POST', `/brands/${brandId}/credit-orders`, {
        amountInr: amount,
        acceptedTerms: true,
        billing: billingBody(billing),
      })
      if (BigInt(made.totalInrMicros) !== subtotal + gst) {
        setError(`The price changed to ${formatRupees(made.totalInrMicros)}. Reload and try again.`)
        return
      }
      if (await takePayment(brandId, made, { businessName: data.brandName, ...payer })) onPaid(amount)
      else setError('The payment was not completed. Nothing was charged.')
    } catch (e) {
      if (e instanceof PaidNotConfirmed) onUnconfirmed()
      else setError(failureWords(e, 'The payment could not be completed. Nothing was charged. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="cols top-gap-l">
      <div className="stack-l">
        <section className="panel pad stack" aria-labelledby="h-amt">
          <h2 id="h-amt" className="head-18">
            How much to add
          </h2>
          <fieldset className="sp-fieldset">
            <legend className="sr-only">The amount to add</legend>
            {data.amountsInr.map((n) => (
              <label key={n} className="check-row">
                <input
                  type="radio"
                  name="amount"
                  value={n}
                  checked={amount === n}
                  onChange={() => setAmount(n)}
                />
                <span>
                  <b>{rupees(n)}</b>
                  <span className="block muted small">{aboutPictures(Math.floor(n / PHOTO_PRICE_INR))}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="small sub">
            Credit lasts 12 months from the day you add it. The oldest is used first.
          </p>
          {data.monthLimit ? (
            <p className="small sub">
              {monthLimitLine(rupees(data.monthLimit.limitInr), formatRupees(data.monthLimit.leftInrMicros))}{' '}
              <Link href={`/b/${brandId}/spending`}>Spending</Link>.
            </p>
          ) : null}
        </section>
        <section className="panel pad stack-l" aria-labelledby="h-bill">
          <h2 id="h-bill" className="head-18">
            Your invoice details
          </h2>
          <p className="small sub">You get a GST tax invoice for every payment.</p>
          <BillingFields idPrefix="bill" states={data.states} value={billing} onChange={setBilling} />
          {billing.stateCode && wrong ? (
            <p className="errtext" role="alert">
              {wrong}
            </p>
          ) : null}
        </section>
      </div>
      <aside className="panel pad sticky" aria-label="Total">
        <h2 className="head-17">Total today</h2>
        <div className="tot">
          <span className="sub">AI credit</span>
          <span>{rupees(amount)}</span>
        </div>
        {split?.kind === 'cgst_sgst' ? (
          <>
            <div className="tot">
              <span className="sub">CGST {half}%</span>
              <span>{formatRupees(split.cgst.toString())}</span>
            </div>
            <div className="tot">
              <span className="sub">SGST {half}%</span>
              <span>{formatRupees(split.sgst.toString())}</span>
            </div>
          </>
        ) : (
          <div className="tot">
            <span className="sub">
              {split ? 'IGST' : 'GST'} {data.gstPercent}%
            </span>
            <span>{formatRupees(gst.toString())}</span>
          </div>
        )}
        <div className="tot big">
          <span>You pay</span>
          <span>{total}</span>
        </div>
        {data.payments === 'off' ? (
          <div className="callout warn" role="status">
            <b>Payments are not set up yet.</b> You cannot pay on this site yet.
          </div>
        ) : (
          <p className="small sub gap-text">
            {stand
              ? 'This site is in testing: the button takes no money.'
              : 'Razorpay’s secure form opens when you press Pay. We never see or store your card details.'}
          </p>
        )}
        <label className="small">
          <input
            id="top-up-terms"
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
          />{' '}
          I accept the <Link href="/terms">service terms</Link> and the{' '}
          <Link href="/refunds">refund rules</Link>. Unused credit is refunded when you close your account.
        </label>
        {error ? (
          <p className="errtext" role="alert">
            {error}
          </p>
        ) : null}
        <button
          className="btn primary full top-gap"
          type="button"
          disabled={busy || !accepted || wrong !== null || data.payments === 'off'}
          onClick={() => void pay()}
        >
          {busy ? 'Working…' : stand ? `Pay ${total} (test payment)` : `Pay ${total}`}
        </button>
        {!billing.stateCode ? <p className="small sub top-gap">Choose your state first.</p> : null}
        {!accepted ? <p className="small sub top-gap">Tick the box to accept the terms first.</p> : null}
      </aside>
    </div>
  )
}
