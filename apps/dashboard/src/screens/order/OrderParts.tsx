'use client'
import Link from 'next/link'
import { formatRupees } from '../customer-words'
import type { Estimate } from './order-draft'

const STEPS = ['Choose', 'Details', 'Pay', 'Questionnaire', 'Agents start'] as const
const SUBS = [
  'What you want marketed',
  'For what you chose',
  'One clear price',
  'Tell us about your business',
  'You watch, you can stop',
]

// The five steps of ordering, with the current one marked (docs/mockups/shop.html).
// `notes` replaces a step's caption (the questionnaire step says how far along it is).
export function OrderSteps({
  current,
  notes = {},
}: {
  current: 0 | 1 | 2 | 3 | 4
  notes?: Partial<Record<number, string>>
}) {
  return (
    <ol className="steps" aria-label="How ordering works">
      {STEPS.map((name, i) => (
        <li key={name} className={i < current ? 'done' : i === current ? 'now' : ''}>
          <b>{name}</b>
          {notes[i] ?? SUBS[i]}
        </li>
      ))}
    </ol>
  )
}

export function Crumbs({ brandId, here }: { brandId: string; here: string }) {
  return (
    <div className="crumbs">
      <Link href={`/b/${brandId}/order`}>Order a service</Link> / {here}
    </div>
  )
}

// The order summary column: one line per chosen item, the tax, and the total.
export function Totals({
  est,
  gstPercent,
  totalLabel,
}: {
  est: Estimate
  gstPercent: number
  totalLabel: string
}) {
  return (
    <>
      <div className="top-gap">
        {est.lines.length === 0 ? (
          <p className="small sub">Nothing chosen yet.</p>
        ) : (
          est.lines.map((l) => (
            <div key={l.key} className="tot">
              <span>{l.label}</span>
              <span>{formatRupees(l.micros.toString())}</span>
            </div>
          ))
        )}
      </div>
      <div className="tot">
        <span className="sub">GST {gstPercent}%</span>
        <span>{formatRupees(est.gst.toString())}</span>
      </div>
      <div className="tot big">
        <span>{totalLabel}</span>
        <span>{formatRupees(est.total.toString())}</span>
      </div>
    </>
  )
}
