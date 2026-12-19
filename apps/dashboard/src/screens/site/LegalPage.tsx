import Link from 'next/link'
import type { ReactNode } from 'react'

// A plain page of numbered sections for the terms and the privacy notice. The draft banner stays until the owner has
// approved the wording (and, for anything legal, had it read by a lawyer).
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
        <p className="proposal small" role="note">
          <b>Draft for review.</b> This wording is not final. It will be read and approved before the first customer
          pays.
        </p>
        {sections.map((s) => (
          <section key={s.heading} className="panel pad stack">
            <h2 className="head-17">{s.heading}</h2>
            {s.body}
          </section>
        ))}
        <p className="small sub">
          See also <Link href="/refunds">Refunds and stopping</Link>, <Link href="/terms">Service terms</Link> and{' '}
          <Link href="/privacy">Privacy notice</Link>.
        </p>
      </div>
    </main>
  )
}
