import Link from 'next/link'
import { PublicSupportContact } from '../../../frame/SupportContact'
import { LegalPage } from '../../../screens/site/LegalPage'
import { DATA_KEPT_DAYS } from '../../../screens/stopping-words'

export const metadata = { title: 'Privacy notice' }

export default function Privacy() {
  return (
    <LegalPage
      title="Privacy notice"
      intro="What we collect, why, who else sees it, and how you can have it removed."
      sections={[
        {
          heading: 'What we collect',
          body: (
            <ul className="plain-list">
              <li>Your name, email address and business name, and your website address.</li>
              <li>Your answers to the questionnaire, and the pictures, videos and documents you upload.</li>
              <li>What we make for you, what you approve, and a record of who did what and when.</li>
              <li>
                Order and payment records (amounts, dates, invoice details). Card details go to Razorpay and
                are never stored by us.
              </li>
              <li>
                The free website check reads only your public pages. We keep the address you typed and the
                result.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Why we use it',
          body: (
            <ul className="plain-list">
              <li>To do the marketing work you ordered, and to show you what was done and what it cost.</li>
              <li>To take payment, issue tax invoices and keep the records the law requires.</li>
              <li>
                To keep the service safe: sign-in checks, and a record of actions that cannot be quietly
                changed.
              </li>
              <li>We do not sell your data and we do not use it to advertise other things to you.</li>
            </ul>
          ),
        },
        {
          heading: 'Who else sees it',
          body: (
            <ul className="plain-list">
              <li>
                <b>AI and design tools</b> we use to do your work (for example Claude, Canva, Runway and
                Higgsfield) get only what a task needs: your brief, your facts and your approved material.
              </li>
              <li>
                <b>Razorpay</b> takes your payment. <b>Meta, Google and LinkedIn</b> receive what you approve
                us to publish through the accounts you connect.
              </li>
              <li>Hosting and email providers handle the data for us, under our instructions.</li>
              <li>We share data with authorities only where the law requires it.</li>
            </ul>
          ),
        },
        {
          heading: 'How long we keep it',
          body: (
            <ul className="plain-list">
              <li>
                While you are a customer, and for {DATA_KEPT_DAYS} days after you stop, your plan, answers,
                uploads and reports stay downloadable by you.
              </li>
              <li>Invoices and payment records are kept for as long as tax law requires.</li>
              <li>
                The record of who did what is kept for 2 years. It is written once and cannot be edited or
                deleted.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Your choices',
          body: (
            <ul className="plain-list">
              <li>You can download what you gave us and what we made for you.</li>
              <li>You can ask us to correct or remove your data, except records we must keep by law.</li>
              <li>
                Ask from your account, or reach a person: <PublicSupportContact /> Refunds are covered in{' '}
                <Link href="/refunds">Refunds and stopping</Link>.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Cookies and security',
          body: (
            <ul className="plain-list">
              <li>
                We use only the cookies needed to keep you signed in and to protect forms. No advertising
                cookies.
              </li>
              <li>
                Sign-in uses a second step, access is limited to the people you add, and each business can see
                only its own data.
              </li>
            </ul>
          ),
        },
      ]}
    />
  )
}
