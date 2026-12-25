import Link from 'next/link'

export const metadata = { title: 'Refunds and stopping' }

// The refund and stopping rules (docs/mockups/refunds.html, decided 16 Dec). They are shown on the website, at checkout
// and in the customer's account, before anyone pays.
export default function Refunds() {
  return (
    <main id="content" className="signup-page">
      <div className="refund-wrap">
        <div className="row wrap gap10">
          <Link href="/">
            <b>Sarathi</b>
          </Link>
          <span className="small sub">Marketing by GVCC</span>
        </div>
        <h1>Refunds and stopping</h1>
        <p className="sub top-gap readable">Shown here, at checkout and in your account, before you pay.</p>
        <div className="grid2 top-gap-l">
          <section className="panel pad stack">
            <h2 className="head-17">Stopping</h2>
            <ul className="plain-list">
              <li>
                <b>Stop renewing at any time,</b> with no fee. Your services keep working until the end of the
                month you paid for, then stop.
              </li>
              <li>
                <b>Stop all</b> pauses every agent at once. It does not cancel anything; start again when you
                are ready.
              </li>
              <li>Your plan, answers, uploads and reports stay downloadable for 90 days after you stop.</li>
            </ul>
          </section>
          <section className="panel pad stack">
            <h2 className="head-17">Your first 7 days</h2>
            <ul className="plain-list">
              <li>
                <b>Changed your mind?</b> Ask within 7 days of your first payment and the monthly fee is
                refunded in full.
              </li>
              <li>
                AI credit already spent on designs and videos you received is not refunded. The rest of it is.
              </li>
              <li>Once per business.</li>
            </ul>
          </section>
          <section className="panel pad stack">
            <h2 className="head-17">After that</h2>
            <ul className="plain-list">
              <li>A month you paid for is not refunded once the 7 days have passed.</li>
              <li>
                <b>If we let you down:</b> if a service could not work for 7 days or more in a row because of
                us, those days are refunded automatically.
              </li>
              <li>
                <b>Unused AI credit</b> is refunded in full when you close your account.
              </li>
            </ul>
          </section>
          <section className="panel pad stack">
            <h2 className="head-17">Mistakes and how refunds arrive</h2>
            <ul className="plain-list">
              <li>
                <b>Charged twice, or charged after you stopped?</b> Always refunded in full, without asking.
              </li>
              <li>
                Refunds go back to how you paid. We start them within 2 working days; banks usually take 5 to
                7 working days.
              </li>
              <li>
                Ad money is paid by you straight to Meta, Google or LinkedIn, so their own rules apply to it.
              </li>
            </ul>
          </section>
        </div>
        <p className="small sub top-gap-l">
          To ask for a refund: Account, then “Ask for a refund”, or write to the support address on your
          invoice.
        </p>
      </div>
    </main>
  )
}
