import Link from 'next/link'
import { CompanyDetails } from '../../../frame/CompanyDetails'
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
            <>
              <p>
                Sarathi is run by GVCC (GSTIN 29AAJCG5930D1ZK). We run a team of AI agents that plan and
                prepare marketing work for your business: search and AI-answer visibility, social and paid
                campaigns, and content. You choose the services, and you see what each agent is doing and what
                it costs. The service is delivered online; nothing is shipped to you.
              </p>
              <CompanyDetails />
              <p className="small">
                <Link href="/contact">Contact us</Link>
              </p>
            </>
          ),
        },
        {
          heading: 'Agreeing to these terms',
          body: (
            <ul className="plain-list">
              <li>They apply when you create an account, use the service or pay for it.</li>
              <li>If you act for a business, you confirm that you may agree for it.</li>
              <li>
                <Link href="/refunds">Refunds and stopping</Link> is part of these terms. The{' '}
                <Link href="/privacy">Privacy notice</Link> says how we handle data.
              </li>
            </ul>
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
                We do not send posts to your social accounts today: you post an approved post yourself and
                mark it as posted. If that changes, we will ask you first.
              </li>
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
              <li>
                You are responsible for the claims in what you approve and publish, including the advertising
                rules for your trade, such as for health, food, money or education.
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
                If your pictures, videos or documents show or name other people, you must have their
                permission.
              </li>
              <li>
                AI can make similar things for others, so we cannot promise that what we make is unique or can
                be registered as yours.
              </li>
            </ul>
          ),
        },
        {
          heading: 'What you must not do',
          body: (
            <>
              <p>Do not use the service to make, upload or publish anything that:</p>
              <ul className="plain-list">
                <li>is unlawful, or markets what you have no right to sell;</li>
                <li>belongs to someone else, or breaks a copyright, trade mark or other right;</li>
                <li>
                  is obscene or sexual, invades someone’s privacy, harasses or insults, or stirs up hatred or
                  violence between groups;
                </li>
                <li>harms a child, or promotes gambling or money laundering;</li>
                <li>
                  is false or misleading, or pretends to be another person or shows them saying or doing what
                  they did not;
                </li>
                <li>is a false document, or concerns making or getting weapons or explosives;</li>
                <li>
                  threatens the security, unity or public order of India, or carries a virus or other harmful
                  code.
                </li>
              </ul>
              <p className="small">
                Do not remove a label that says a picture or video was made or changed with AI. Do not try to
                break into the service, overload it, or copy it.
              </p>
            </>
          ),
        },
        {
          heading: 'If these rules are broken',
          body: (
            <ul className="plain-list">
              <li>
                We may remove the content, and suspend or end your account at once, and we will say why unless
                the law stops us.
              </li>
              <li>
                The person responsible may be punished under the law, including the Information Technology
                Act, the Bharatiya Nyaya Sanhita, the Protection of Children from Sexual Offences Act,
                election law and the laws protecting women.
              </li>
              <li>
                As the law allows, we may identify the person and give their details to a victim who
                complains, and we report an offence that must be reported to the authorities.
              </li>
            </ul>
          ),
        },
        {
          heading: 'Other companies’ services',
          body: (
            <p>
              Search engines, social networks, ad platforms and the payment service have their own rules,
              which apply to you too. We are not responsible for their changes, outages, refusals or
              decisions.
            </p>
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
                If someone claims against us because of material you gave us or a claim you approved, you will
                meet that claim and our reasonable costs, except where we were at fault.
              </li>
              <li>
                We are not responsible for delay caused by things outside our reasonable control, such as
                power or network failures, a provider’s outage or a government order.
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
