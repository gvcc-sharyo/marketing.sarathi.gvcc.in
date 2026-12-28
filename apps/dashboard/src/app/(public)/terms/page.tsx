import Link from 'next/link'
import { PublicSupportContact } from '../../../frame/SupportContact'
import { Complaints } from '../../../screens/site/Complaints'
import { LegalPage } from '../../../screens/site/LegalPage'
import { EACH_MONTH_PAID } from '../../../screens/stopping-words'

export const metadata = { title: 'Service terms' }

export default function Terms() {
  return (
    <LegalPage
      title="Service terms"
      intro="What you get, what we ask of you, and what each of us is responsible for. Plain words, shown before you pay."
      sections={[
        {
          heading: 'Who we are and what we do',
          body: (
            <p>
              Sarathi is run by GVCC (GSTIN 29AAJCG5930D1ZK). We run a team of AI agents that plan and prepare
              marketing work for your business: search and AI-answer visibility, social and paid campaigns,
              and content. You choose the services, and you see what each agent is doing and what it costs.
            </p>
          ),
        },
        {
          heading: 'Your account',
          body: (
            <ul className="plain-list">
              <li>You must be 18 or older, and able to agree to these terms for your business.</li>
              <li>You must give true details and keep your password private.</li>
              <li>
                You are responsible for what happens under your account, and for the people you add to it.
              </li>
              <li>
                You must have the right to market the business, the website and the pictures and videos you
                give us.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Prices, tax and payment',
          body: (
            <ul className="plain-list">
              <li>Prices are shown in rupees before you pay. GST at 18% is added and shown separately.</li>
              <li>
                Each service is paid for by the month. {EACH_MONTH_PAID} AI credit is a one-time top-up that
                lasts 12 months.
              </li>
              <li>Payments are taken by Razorpay. We never see or store your card details.</li>
              <li>
                Ad money is not part of our price. You pay it straight to Meta, Google or LinkedIn, and you
                set the limit.
              </li>
              <li>
                Refunds and stopping are set out in <Link href="/refunds">Refunds and stopping</Link>.
              </li>
            </ul>
          ),
        },
        {
          heading: 'You stay in control',
          body: (
            <ul className="plain-list">
              <li>Nothing is posted, published or spent on ads until you approve it.</li>
              <li>
                You can pause one agent, or press Stop all to pause every agent and all publishing at once.
              </li>
              <li>You can stop at any time, with no fee: do not pay for the next month.</li>
            </ul>
          ),
        },
        {
          heading: 'What the AI can and cannot promise',
          body: (
            <ul className="plain-list">
              <li>
                AI makes mistakes. That is why you approve every post, ad and budget, and why we show what
                each agent is working from.
              </li>
              <li>
                We work to improve how findable you are, but we cannot promise a ranking, a number of visitors
                or sales. Search engines and AI assistants decide that.
              </li>
              <li>
                AI tools and platforms can change or be unavailable. We will tell you if a service cannot
                work.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Content and ownership',
          body: (
            <ul className="plain-list">
              <li>What you give us stays yours. You allow us to use it only to do the work you ordered.</li>
              <li>
                The posts, designs and reports we prepare for you are yours to use once they are approved.
              </li>
              <li>
                You must not use the service for anything unlawful, misleading or harmful, or to market what
                you have no right to sell.
              </li>
            </ul>
          ),
        },
        {
          heading: 'If something goes wrong',
          body: (
            <ul className="plain-list">
              <li>We do the work with reasonable care and skill, and put right what we got wrong.</li>
              <li>
                We are not liable for lost profit or lost sales, or for loss that neither of us could
                reasonably have expected.
              </li>
              <li>
                For a claim about a service, the most we owe is what you paid us for that service in the 12
                months before the claim.
              </li>
              <li>
                Nothing in these terms takes away a right that the law does not allow to be taken away,
                including your rights as a consumer.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Stopping and changes',
          body: (
            <ul className="plain-list">
              <li>
                We may stop a service if it is misused or if a payment fails and is not put right, and we will
                say why.
              </li>
              <li>
                We will tell you before any change to these terms or to prices takes effect for your next
                month.
              </li>
              <li>
                These terms are governed by the laws of India, and the courts in Karnataka decide disputes
                about them.
              </li>
              <li>
                Questions about these terms: <PublicSupportContact />
              </li>
            </ul>
          ),
        },
        { heading: 'Complaints', body: <Complaints /> },
      ]}
    />
  )
}
