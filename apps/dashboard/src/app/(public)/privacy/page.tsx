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
      intro="What we collect, why, who else sees it, how long we keep it, and what you can ask us to do."
      sections={[
        {
          heading: 'Who is responsible',
          body: (
            <p>
              GVCC (GSTIN 29AAJCG5930D1ZK) runs Sarathi and decides how your data is used. To reach us:{' '}
              <PublicSupportContact />
            </p>
          ),
        },
        {
          heading: 'What we collect, and why',
          body: (
            <ul className="plain-list">
              <li>
                <b>Your account:</b> your name, email address, business name, website and password (stored
                only in a scrambled form), and the second sign-in step. To make and protect your account.
              </li>
              <li>
                <b>Sign-ins:</b> your internet address, the browser you use and the time. To keep the account
                safe.
              </li>
              <li>
                <b>About your business:</b> your answers to the questionnaire, the pictures, videos and
                documents you upload, and the names and addresses of your social pages and ad accounts. To do
                the work you ordered. We never ask for the password of your social accounts.
              </li>
              <li>
                <b>Public information:</b> we read your website and public pages about your business and
                market. To research and check your marketing.
              </li>
              <li>
                <b>The work:</b> what we make for you, your comments and approvals, and a record of who did
                what and when. To show you what was done and what it cost.
              </li>
              <li>
                <b>Orders:</b> the services, amounts and dates, the name, address, state and GSTIN for your
                invoice, and the payment reference. To take payment, issue tax invoices and keep the records
                the law requires. Card details go to Razorpay and are never stored by us.
              </li>
              <li>
                <b>Messages to us:</b> what you write or send us. To answer you and settle complaints.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Your consent',
          body: (
            <ul className="plain-list">
              <li>
                By creating an account or paying you agree to this use of your data, for the service you asked
                for and nothing else.
              </li>
              <li>
                You can withdraw your consent at any time by writing to us. We then stop, except for records
                the law requires us to keep. It does not undo work already done.
              </li>
              <li>We do not sell your data, and we do not use it to advertise other things to you.</li>
            </ul>
          ),
        },
        {
          heading: 'Who else sees it',
          body: (
            <ul className="plain-list">
              <li>
                <b>Anthropic (Claude)</b>, the AI that does most of the work, gets what a task needs: your
                brief, facts, documents and pictures. It may search the public web for the task.
              </li>
              <li>
                <b>Google</b>: Gemini gets questions about your business when we check how AI answers describe
                it, and the PageSpeed test gets the address of a public page when we measure its speed. For a
                photo made with AI, it gets a short description of the scene to show.
              </li>
              <li>
                <b>Razorpay</b> takes your payment and gets the amount, your name, email address and business
                name.
              </li>
              <li>
                <b>Cloudflare</b> carries the web traffic and stores encrypted backups. <b>Sentry</b> receives
                error reports, with email addresses and the contents of requests removed.
              </li>
              <li>Our hosting and email providers handle the data for us, under our instructions.</li>
              <li>If our team finishes a picture in a design tool such as Canva, that tool handles it.</li>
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
                While you are a customer, and for {DATA_KEPT_DAYS} days after you stop. In those days you can
                ask us for a copy of your plan, answers, uploads and reports. Then we delete them.
              </li>
              <li>Invoices and payment records are kept for as long as tax law requires.</li>
              <li>
                The record of who did what cannot be edited or deleted from the service. It is kept for as
                long as security and the law need it.
              </li>
              <li>Deleted data can remain in encrypted backups for up to 12 months, until they expire.</li>
            </ul>
          ),
        },
        {
          heading: 'Your choices',
          body: (
            <ul className="plain-list">
              <li>You can download your invoices and reports from your account.</li>
              <li>
                You can ask us for a copy of what we hold about you and who has received it, and ask us to
                correct or delete it, except records we must keep by law. We answer within one month.
              </li>
              <li>You can name a person to use these rights for you if you die or cannot act.</li>
              <li>
                Write to us: <PublicSupportContact /> Refunds are covered in{' '}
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
                We use only the cookies needed to keep you signed in. Your browser also remembers your last
                business and an unfinished order. No advertising or tracking tools. Razorpay’s payment window
                may set its own cookies.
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
        {
          heading: 'Changes to this notice',
          body: <p>We will tell you before a change that matters to how we use your data takes effect.</p>,
        },
      ]}
    />
  )
}
