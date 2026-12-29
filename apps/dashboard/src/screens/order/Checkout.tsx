'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { api, ApiError } from '../../api/client'
import { noContent, orderCreatedReply, orderStatusReply, shopReply } from '../../api/schemas'
import { useLoad } from '../../api/use-load'
import { LoadError } from '../../frame/LoadError'
import { useShell } from '../../frame/shell-context'
import { formatRupees } from '../customer-words'
import { failureWords } from '../onboarding-words'
import { EACH_MONTH_PAID } from '../stopping-words'
import { BillingFields } from './BillingFields'
import { billingBody, billingProblem, emptyBilling, splitTax } from './gst'
import { clearDraft, estimate, onSale, platformsWithoutChoice, selectionOf, notRunning } from './order-draft'
import { Crumbs, OrderSteps } from './OrderParts'
import { CHECKOUT_INCLUDES, POSTS_ONLY, renewalDay } from './order-words'
import { payWithRazorpay } from './razorpay'
import { useDraft } from './use-draft'

// Check your order and pay (docs/mockups/checkout.html). The server prices the order again from the choices and
// opens it with the payment provider; the amount charged is the server's, and a difference from this page stops the
// payment before any money moves.
export function Checkout({ brandId }: { brandId: string }) {
  const router = useRouter()
  const { session } = useShell()
  const loaded = useLoad(() => api(shopReply, 'GET', `/brands/${brandId}/shop`), `shop-${brandId}`)
  const { draft: stored, ready } = useDraft(brandId)
  const [accepted, setAccepted] = useState(false)
  const [billing, setBilling] = useState(emptyBilling)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The address must be confirmed first: offer the link again (only where the deployment asks for it).
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [sent, setSent] = useState(false)

  if (loaded.state === 'loading' || !ready) return <p className="page muted">Loading…</p>
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="your order" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  const shop = loaded.data
  const draft = notRunning(onSale(stored, shop.paidAds), shop.services)
  const est = estimate(draft, shop.services, shop.gstPercent)
  const empty = est.lines.length === 0 || platformsWithoutChoice(draft)
  const stand = shop.payments === 'stand_in'
  const total = formatRupees(est.total.toString())
  const renewal = formatRupees(
    (
      (est.lines.filter((l) => l.key !== 'content').reduce((s, l) => s + l.micros, 0n) *
        BigInt(100 + shop.gstPercent)) /
      100n
    ).toString(),
  )
  const billingWrong = billingProblem(billing, shop.states)
  // Once the state is known, the tax shows as it will on the invoice: CGST and SGST in the seller's state, else IGST.
  const split =
    billing.stateCode && shop.sellerStateCode
      ? splitTax(est.gst, shop.sellerStateCode, billing.stateCode, billing.sez)
      : null
  const half = shop.gstPercent / 2

  const pay = async () => {
    setBusy(true)
    setError(null)
    setUnconfirmed(false)
    try {
      const made = await api(orderCreatedReply, 'POST', `/brands/${brandId}/orders`, {
        selection: selectionOf(draft),
        acceptedTerms: true,
        billing: billingBody(billing),
      })
      if (BigInt(made.totalInrMicros) !== est.total) {
        setError(`The price changed to ${formatRupees(made.totalInrMicros)}. Check your order and try again.`)
        return
      }
      if (made.provider === 'stand_in') {
        await api(orderStatusReply, 'POST', `/brands/${brandId}/orders/${made.orderId}/stand-in-pay`)
      } else {
        if (!made.keyId) throw new Error('The payment form has no key.')
        const done = await payWithRazorpay({
          keyId: made.keyId,
          amountPaise: made.amountPaise,
          providerOrderId: made.providerOrderId,
          businessName: shop.brandName,
          payerName: session.user.name,
          payerEmail: session.user.email,
        })
        if (done === null) {
          setError('The payment was not completed. Nothing was charged.')
          return
        }
        await api(orderStatusReply, 'POST', `/brands/${brandId}/orders/${made.orderId}/confirm`, {
          paymentId: done.razorpay_payment_id,
          signature: done.razorpay_signature,
        })
      }
      clearDraft(brandId)
      router.push(`/b/${brandId}/order/welcome?order=${made.orderId}`)
    } catch (e) {
      setUnconfirmed(e instanceof ApiError && e.code === 'email_unconfirmed')
      setSent(false)
      setError(failureWords(e, 'The payment could not be completed. Nothing was charged. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  const sendAgain = async () => {
    try {
      await api(noContent, 'POST', '/account/confirm-email/send', {})
      setSent(true)
    } catch (e) {
      setError(failureWords(e, 'The link could not be sent. Try again.'))
    }
  }

  return (
    <main id="content" className="page">
      <Crumbs brandId={brandId} here="Pay" />
      <div className="page-head">
        <div>
          <h1>Check your order and pay</h1>
          <p>
            This is everything you are buying. The agents start after you pay and finish the questionnaire.
          </p>
        </div>
        <div className="actions">
          <span className="phase">Self-serve</span>
        </div>
      </div>
      <OrderSteps current={2} />
      <div className="cols top-gap-l">
        <div className="stack-l">
          <section className="panel" aria-labelledby="h-ord">
            <div className="sec-head pad-head">
              <h2 id="h-ord">Your order</h2>
              <p>
                <Link href={`/b/${brandId}/order`}>Change</Link>
              </p>
            </div>
            <div className="scroll-x">
              <table className="t">
                <thead>
                  <tr>
                    <th>Service</th>
                    <th>What it includes</th>
                    <th className="num">Per month</th>
                  </tr>
                </thead>
                <tbody>
                  {est.lines.length === 0 ? (
                    <tr>
                      <td colSpan={3}>
                        Nothing chosen yet. <Link href={`/b/${brandId}/order`}>Choose services</Link>.
                      </td>
                    </tr>
                  ) : (
                    est.lines.map((l) => (
                      <tr key={l.key}>
                        <td>
                          <b>{l.label}</b>
                        </td>
                        <td>
                          {(shop.paidAds ? undefined : POSTS_ONLY[l.key]?.includes) ??
                            CHECKOUT_INCLUDES[l.key] ??
                            ''}
                          {draft.platforms.find((p) => p.key === l.key && p.paid && p.adCapInr > 0) ? (
                            <>
                              <br />
                              <span className="small sub">
                                Ad budget cap{' '}
                                {formatRupees(
                                  String(draft.platforms.find((p) => p.key === l.key)!.adCapInr * 1_000_000),
                                )}{' '}
                                (paid to the platform by you)
                              </span>
                            </>
                          ) : null}
                        </td>
                        <td className="num">{formatRupees(l.micros.toString())}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel pad stack-l" aria-labelledby="h-bill">
            <h2 id="h-bill" className="head-18">
              Your invoice details
            </h2>
            <p className="small sub">You get a GST tax invoice for every payment.</p>
            <BillingFields idPrefix="bill" states={shop.states} value={billing} onChange={setBilling} />
            {billing.stateCode && billingWrong ? (
              <p className="errtext" role="alert">
                {billingWrong}
              </p>
            ) : null}
          </section>

          <section className="panel pad stack-l" aria-labelledby="h-pay">
            <h2 id="h-pay" className="head-18">
              Payment
            </h2>
            {shop.payments === 'off' ? (
              <div className="callout warn" role="status">
                <b>Payments are not set up yet.</b> You cannot pay on this site yet.
              </div>
            ) : stand ? (
              <div className="callout" role="status">
                <b>Test payment.</b> This site is in testing: the button takes no money and no card or bank is
                involved. The order is recorded as paid so you can see what happens next.
              </div>
            ) : (
              <div className="drop">
                Razorpay’s secure form opens when you press Pay: UPI, cards, net banking and wallets.
                <br />
                <span className="small">We never see or store your card details.</span>
              </div>
            )}
            <label className="small">
              <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /> I
              accept the <Link href="/terms">service terms</Link>, the{' '}
              <Link href="/privacy">privacy notice</Link> and the refund rules below.
            </label>
            <div className="proposal">
              <b>
                Stopping and refunds (<Link href="/refunds">full rules</Link>):
              </b>{' '}
              {EACH_MONTH_PAID} To stop, do not pay for the next month; there is no fee. Changed your mind?
              Ask within 7 days of this payment and the monthly fee is refunded in full. After that, days we
              could not deliver are refunded, and unused AI credit is refunded when you close your account. A
              person checks and makes every refund.
            </div>
          </section>

          <section className="panel pad" aria-labelledby="h-next">
            <h2 id="h-next" className="head-18">
              What happens after you pay
            </h2>
            <ol className="steps top-gap-l">
              <li className="now">
                <b>Today</b>Receipt shown here, and your questionnaire opens
              </li>
              <li>
                <b>Within a few minutes</b>We read your public website while you answer
              </li>
              <li>
                <b>When you finish</b>The agents start, and you can watch each one
              </li>
            </ol>
          </section>
        </div>

        <aside className="panel pad sticky" aria-label="Total">
          <h2 className="head-17">Total today</h2>
          <div className="tot">
            <span className="sub">Services</span>
            <span>{formatRupees(est.subtotal.toString())}</span>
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
                {split ? 'IGST' : 'GST'} {shop.gstPercent}%
              </span>
              <span>{formatRupees(est.gst.toString())}</span>
            </div>
          )}
          <div className="tot big">
            <span>You pay</span>
            <span>{total}</span>
          </div>
          <p className="small sub gap-text">
            Next payment due on {renewalDay()}: {renewal} including GST, if you want another month.{' '}
            {EACH_MONTH_PAID} AI credit is topped up only when you choose.
            {shop.paidAds ? ' Ad spend is not included.' : null}
          </p>
          {error ? (
            <p className="errtext" role="alert">
              {error}
            </p>
          ) : null}
          {unconfirmed ? (
            sent ? (
              <p className="small" role="status">
                Sent to {session.user.email}. Open the link, then press Pay again.
              </p>
            ) : (
              <button className="btn" type="button" onClick={() => void sendAgain()}>
                Send the link again
              </button>
            )
          ) : null}
          <button
            className="btn primary full"
            type="button"
            disabled={busy || empty || !accepted || billingWrong !== null || shop.payments === 'off'}
            onClick={() => void pay()}
          >
            {busy ? 'Working…' : stand ? `Pay ${total} (test payment)` : `Pay ${total}`}
          </button>
          {!empty && !billing.stateCode ? (
            <p className="small sub top-gap">Choose your state first.</p>
          ) : null}
          {!accepted && !empty ? (
            <p className="small sub top-gap">Tick the box to accept the terms first.</p>
          ) : null}
        </aside>
      </div>
    </main>
  )
}
