import Link from 'next/link'
import type { ReactNode } from 'react'
import { TERMS_VERSION } from './terms-version'

// A plain page of sections for the terms and the privacy notice (ruling R245: the owner approved this wording on
// 28 Dec 2026; no lawyer has read it). Every statement must match what the product does. Move TERMS_VERSION on a change.
const LAST_UPDATED = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(
  new Date(TERMS_VERSION),
)
export function LegalPage({
  title,
  intro,
  sections,
}: {
  title: string
  intro: string
  sections: { heading: string; body: ReactNode }[]
}) {
  return (
    <main id="content" className="signup-page">
      <div className="refund-wrap legal">
        <div className="row wrap gap10">
          <Link href="/">
            <b>Sarathi</b>
          </Link>
          <span className="small sub">Marketing by GVCC</span>
        </div>
        <h1>{title}</h1>
        <p className="sub top-gap readable">{intro}</p>
        <p className="small sub">Last updated {LAST_UPDATED}</p>
        {sections.map((s) => (
          <section key={s.heading} className="panel pad stack">
            <h2 className="head-17">{s.heading}</h2>
            {s.body}
          </section>
        ))}
        <p className="small sub">
          See also <Link href="/refunds">Refunds and stopping</Link>, <Link href="/terms">Service terms</Link>
          , <Link href="/privacy">Privacy notice</Link> and <Link href="/contact">Contact us</Link>.
        </p>
      </div>
    </main>
  )
}
