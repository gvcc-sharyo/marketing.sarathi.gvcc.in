import Link from 'next/link'
import { PublicSupportContact } from '../../../frame/SupportContact'
import { Complaints } from '../../../screens/site/Complaints'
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
              <li>
                When you sign in, your internet address and the browser you use, to keep your account safe.
              </li>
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
                We use your data only for the service you asked for. You can withdraw your consent at any
                time. We then stop, except for records the law requires us to keep.
              </li>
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
                <b>AI and design tools</b> we use to do your work (for example Claude, Gemini, Canva, Runway
                and Higgsfield) get only what a task needs: your brief, your facts and your approved material.
              </li>
              <li>
                <b>Google’s PageSpeed test</b> receives the address of a public web page when we measure its
                speed.
              </li>
              <li>
                <b>Razorpay</b> takes your payment. <b>Meta, Google and LinkedIn</b> receive what you approve
                us to publish through the accounts you connect.
              </li>
              <li>Hosting and email providers handle the data for us, under our instructions.</li>
              <li>Some of these providers process data outside India.</li>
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
              <li>
                You can ask what we hold about you and who has received it, and ask us to correct or remove
                it, except records we must keep by law.
              </li>
              <li>You can name a person to use these rights for you if you die or cannot act.</li>
              <li>
                Ask from your account, or reach a person: <PublicSupportContact /> Refunds are covered in{' '}
                <Link href="/refunds">Refunds and stopping</Link>.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Complaints about your data',
          body: (
            <>
              <Complaints />
              <p className="small">
                If we do not put it right, you may complain to the Data Protection Board of India, as the law
                allows.
              </p>
            </>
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
              <li>
                If a security breach affects your data, we will tell you and the authorities as the law
                requires.
              </li>
              <li>The service is for businesses and for people 18 or older, not for children.</li>
            </ul>
          ),
        },
      ]}
    />
  )
}
