'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import { orderReply } from '../../api/schemas'
import { useLoad } from '../../api/use-load'
import { LoadError } from '../../frame/LoadError'
import { useShell } from '../../frame/shell-context'
import { formatRupees } from '../customer-words'
import { dayAndTime, longDay, platformNames } from './order-words'

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name
}

const orderFromAddress = (): string => new URLSearchParams(window.location.search).get('order') ?? ''

// Payment received (docs/mockups/welcome.html): what happens now, and the receipt. If the bank's confirmation is a
// moment behind the browser's, the page waits for it and says so.
export function Welcome({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const [orderId, setOrderId] = useState<string | null>(null)
  useEffect(() => setOrderId(orderFromAddress()), [])
  const loaded = useLoad(
    () => (orderId ? api(orderReply, 'GET', `/brands/${brandId}/orders/${orderId}`) : Promise.resolve(null)),
    `order-${orderId}`,
  )
  const waiting = loaded.state === 'ready' && loaded.data !== null && loaded.data.state === 'created'
  const { refresh } = loaded
  useEffect(() => {
    if (!waiting) return
    const id = window.setInterval(() => void refresh(), 3000)
    return () => window.clearInterval(id)
  }, [waiting, refresh])

  if (orderId === null || loaded.state === 'loading') return <p className="page muted">Loading…</p>
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="your receipt" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  const order = loaded.data
  if (!order) {
    return (
      <main id="content" className="page">
        <div className="callout warn" role="alert">
          <b>There is no order here.</b> <Link href={`/b/${brandId}/order`}>Order a service</Link>.
        </div>
      </main>
    )
  }
  if (order.state === 'created') {
    return (
      <main id="content" className="page">
        <div className="page-head">
          <div>
            <h1>Waiting for your bank to confirm</h1>
            <p>
              This usually takes a few seconds. This page updates by itself. Nothing is charged twice if you
              wait.
            </p>
          </div>
        </div>
      </main>
    )
  }
  const first = firstName(session.user.name)
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Payment received. Thank you, {first}.</h1>
          <p>
            Your order is confirmed. Your receipt is below, and we are emailing a confirmation to{' '}
            {session.user.email}.
          </p>
        </div>
        <div className="actions">
          <span className="tag ok">Paid</span>
        </div>
      </div>
      <div className="cols">
        <div className="stack-l">
          <section className="panel pad">
            <h2 className="head-18">What happens now</h2>
            <ol className="stack steps-list">
              <li className="row top-aligned">
                <span className="tag info plain num-tag">1</span>
                <div>
                  <b>Answer the questionnaire</b>
                  <div className="small sub">
                    About 15 minutes. It saves as you type, and you can leave and come back.
                  </div>
                </div>
              </li>
              <li className="row top-aligned">
                <span className="tag info plain num-tag">2</span>
                <div>
                  <b>Connect your accounts</b>
                  <div className="small sub">
                    {order.selection.platforms.length > 0 ? (
                      <>
                        {platformNames(order.selection.platforms.map((p) => p.key))}, so the right posts are
                        prepared. <Link href={`/b/${brandId}/accounts`}>Connect your accounts</Link>
                      </>
                    ) : (
                      'Nothing to connect for the services you chose.'
                    )}
                  </div>
                </div>
              </li>
              <li className="row top-aligned">
                <span className="tag info plain num-tag">3</span>
                <div>
                  <b>Your agents start</b>
                  <div className="small sub">
                    The first work reaches you for approval within a few hours of the questionnaire. Nothing
                    is published without your yes.
                  </div>
                </div>
              </li>
            </ol>
            <div className="row top-gap-l">
              <Link className="btn primary" href={`/b/${brandId}/order/questionnaire`}>
                Start the questionnaire
              </Link>
              <Link className="btn" href={`/b/${brandId}/order/starting`}>
                See what is being set up
              </Link>
              <Link className="btn" href={`/b/${brandId}`}>
                Go to Home
              </Link>
            </div>
            <p className="small sub top-gap">You can leave and come back. Nothing is lost.</p>
          </section>
        </div>
        <aside className="panel pad">
          <h2 className="head-17">Receipt</h2>
          <dl className="kv kv-receipt">
            <dt>Invoice</dt>
            <dd>{order.invoiceNo ?? ''}</dd>
            <dt>Date</dt>
            <dd>{order.paidAt ? dayAndTime(order.paidAt) : ''}</dd>
            <dt>Paid by</dt>
            <dd>{order.method ?? 'Online payment'}</dd>
            <dt>Covers</dt>
            <dd>
              {order.periodStart && order.periodEnd
                ? `${longDay(order.periodStart)} to ${longDay(order.periodEnd)}`
                : ''}
            </dd>
          </dl>
          <hr className="rule" />
          {order.lines.map((l) => (
            <div key={l.serviceKey} className="tot">
              <span>{l.label}</span>
              <span>{formatRupees(l.amountInrMicros)}</span>
            </div>
          ))}
          {order.tax?.kind === 'cgst_sgst' ? (
            <>
              <div className="tot">
                <span className="sub">CGST {order.gstPercent / 2}%</span>
                <span className="sub">{formatRupees(order.tax.cgstInrMicros)}</span>
              </div>
              <div className="tot">
                <span className="sub">SGST {order.gstPercent / 2}%</span>
                <span className="sub">{formatRupees(order.tax.sgstInrMicros)}</span>
              </div>
            </>
          ) : (
            <div className="tot">
              <span className="sub">
                {order.tax ? 'IGST' : 'GST'} {order.gstPercent}%
              </span>
              <span className="sub">{formatRupees(order.gstInrMicros)}</span>
            </div>
          )}
          <div className="tot big">
            <span>Paid</span>
            <span>{formatRupees(order.totalInrMicros)}</span>
          </div>
          <div className="row top-gap-l">
            {order.invoiceStatus === 'ready' ? (
              <a
                className="btn sm primary"
                href={`/api/v1/brands/${brandId}/orders/${order.id}/invoice`}
                download
              >
                Download invoice
              </a>
            ) : null}
            <button className="btn sm" type="button" onClick={() => window.print()}>
              Print receipt
            </button>
          </div>
          {order.invoiceStatus === 'being_set_up' ? (
            <p className="small sub top-gap">
              Invoice details are being set up. Your tax invoice will be in Account.
            </p>
          ) : null}
          {order.invoiceStatus === 'needs_state' ? (
            <p className="small sub top-gap">
              Add your state in <Link href={`/b/${brandId}/account`}>Account</Link> to get your tax invoice.
            </p>
          ) : null}
        </aside>
      </div>
    </main>
  )
}
