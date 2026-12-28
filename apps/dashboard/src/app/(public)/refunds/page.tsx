import Link from 'next/link'
import { PublicSupportContact } from '../../../frame/SupportContact'
import { DATA_KEPT_AFTER_STOPPING, EACH_MONTH_PAID } from '../../../screens/stopping-words'

export const metadata = { title: 'Refunds and stopping' }

// The refund and stopping rules (ruling R192, decided 16 Dec), as they work today: each month is paid by the
// customer, nothing is charged automatically, and a refund is asked for in writing and made by a person. Shown on
// the website, at checkout and in the customer's account, before anyone pays.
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
            <h2 className="head-17">Paying and stopping</h2>
            <ul className="plain-list">
              <li>
                <b>{EACH_MONTH_PAID}</b>
              </li>
              <li>
                <b>To stop,</b> do not pay for the next month. There is no fee. Your services keep working
                until the end of the month you paid for.
              </li>
              <li>
                <b>Stop all</b> pauses every agent at once. It does not cancel anything; start again when you
                are ready.
              </li>
              <li>{DATA_KEPT_AFTER_STOPPING}</li>
            </ul>
          </section>
          <section className="panel pad stack">
            <h2 className="head-17">What we refund</h2>
            <ul className="plain-list">
              <li>
                <b>Charged twice for the same thing?</b> The extra payment is refunded in full.
              </li>
              <li>
                <b>Paid for a service we did not deliver?</b> If a service could not work for 7 days or more
                in a row because of us, those days are refunded.
              </li>
              <li>
                <b>Changed your mind?</b> Ask within 7 days of your first payment and the monthly fee is
                refunded in full, once per business. AI credit already spent on designs and videos you
                received is not refunded.
              </li>
              <li>Otherwise a month you paid for is not refunded once those 7 days have passed.</li>
              <li>
                <b>Unused AI credit</b> is refunded in full when you close your account.
              </li>
            </ul>
          </section>
          <section className="panel pad stack">
            <h2 className="head-17">How to ask for a refund</h2>
            <ul className="plain-list">
              <li>Every refund is checked and made by a person.</li>
              <li>
                Write to us with your invoice number and what went wrong. <PublicSupportContact />
              </li>
              <li>
                Refunds go back to how you paid. We usually start one within 2 working days of agreeing it;
                banks usually take 5 to 7 working days.
              </li>
              <li>
                Ad money is paid by you straight to Meta, Google or LinkedIn, so their own rules apply to it.
              </li>
            </ul>
          </section>
        </div>
      </div>
    </main>
  )
}
