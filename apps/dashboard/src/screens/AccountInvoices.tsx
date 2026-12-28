'use client'
import { useState } from 'react'
import { api } from '../api/client'
import { billingAddedReply, invoicesReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { LoadError } from '../frame/LoadError'
import { formatRupees } from './customer-words'
import { failureWords } from './onboarding-words'
import { BillingFields } from './order/BillingFields'
import { billingBody, billingProblem, emptyBilling, type GstState } from './order/gst'
import { longDay } from './order/order-words'

// The invoice date is the payment's day in India, as on the invoice.
const indiaDay = (iso: string): string =>
  longDay(new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10))

// The Invoices section of Account: one row per payment with its GST tax invoice to download. An order paid before
// checkout asked for the state gets a small form to add it first (owner ruling R243). Its own component, so the
// Account screen can be rebuilt around it.
export function AccountInvoices({ brandId }: { brandId: string }) {
  const loaded = useLoad(
    () => api(invoicesReply, 'GET', `/brands/${brandId}/invoices`),
    `invoices-${brandId}`,
  )
  const [adding, setAdding] = useState<string | null>(null)
  return (
    <section className="sec" aria-labelledby="h-invoices">
      <div className="sec-head">
        <h2 id="h-invoices">Invoices</h2>
      </div>
      {loaded.state === 'loading' ? <p className="muted">Loading…</p> : null}
      {loaded.state === 'error' ? (
        <LoadError what="your invoices" error={loaded.error} onRetry={loaded.retry} />
      ) : null}
      {loaded.state === 'ready' && loaded.data.items.length === 0 ? (
        <Empty title="No invoices yet.">Each payment you make gets a GST tax invoice here.</Empty>
      ) : null}
      {loaded.state === 'ready' && loaded.data.items.length > 0 ? (
        <div className="panel scroll-x">
          <table className="t">
            <thead>
              <tr>
                <th>Date</th>
                <th>Invoice</th>
                <th className="num">Amount</th>
                <th>
                  <span className="sr-only">Download</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loaded.data.items.map((i) => (
                <tr key={i.orderId}>
                  <td>{indiaDay(i.paidAt)}</td>
                  <td>{i.invoiceNo}</td>
                  <td className="num">{formatRupees(i.totalInrMicros)}</td>
                  <td>
                    {i.status === 'ready' ? (
                      <a href={`/api/v1/brands/${brandId}/orders/${i.orderId}/invoice`} download>
                        Download
                      </a>
                    ) : i.status === 'being_set_up' ? (
                      <span className="small sub">Invoice details are being set up.</span>
                    ) : adding === i.orderId ? null : (
                      <span className="small">
                        Add your state to get this invoice.{' '}
                        <button className="btn sm" type="button" onClick={() => setAdding(i.orderId)}>
                          Add your state
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {adding ? (
            <AddState
              brandId={brandId}
              orderId={adding}
              states={loaded.data.states}
              onDone={async () => {
                setAdding(null)
                await loaded.refresh()
              }}
              onCancel={() => setAdding(null)}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function AddState({
  brandId,
  orderId,
  states,
  onDone,
  onCancel,
}: {
  brandId: string
  orderId: string
  states: GstState[]
  onDone: () => Promise<void>
  onCancel: () => void
}) {
  const [billing, setBilling] = useState(emptyBilling)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const problem = billingProblem(billing, states)
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api(
        billingAddedReply,
        'POST',
        `/brands/${brandId}/orders/${orderId}/billing`,
        billingBody(billing),
      )
      await onDone()
    } catch (e) {
      setError(failureWords(e, 'Your details could not be saved. Try again.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="pad stack"
      aria-label="Add your state"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <p className="small">These details go on the invoice and cannot be changed afterwards.</p>
      <BillingFields idPrefix="old-bill" states={states} value={billing} onChange={setBilling} />
      {billing.stateCode && problem ? (
        <p className="errtext" role="alert">
          {problem}
        </p>
      ) : null}
      {error ? (
        <p className="errtext" role="alert">
          {error}
        </p>
      ) : null}
      <div className="row">
        <button className="btn primary" type="submit" disabled={busy || problem !== null}>
          {busy ? 'Saving…' : 'Save and get the invoice'}
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
