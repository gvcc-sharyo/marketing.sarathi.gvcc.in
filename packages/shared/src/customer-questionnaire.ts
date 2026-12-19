import type { QuestionKey } from './questionnaire.ts'

// The customer's own questionnaire (docs/mockups/customer-questionnaire.html): a fixed set of questions in parts,
// asked of a self-serve customer after they pay. Each question settles one questionnaire key, so finishing it uses
// the same path as the owner-run one: every answer becomes an owner statement and, on a profile key, a profile item.

export interface CustomerQuestion {
  key: QuestionKey
  text: string
  why: string
  // Two to six choices, or none for free text. The customer may always write their own answer instead.
  options: string[]
  long: boolean
  // Needed before the agents start (the parts the agents cannot begin without).
  needed: boolean
}

export interface CustomerPart {
  id: number
  title: string
  // The line under the part's heading, as the mockup words it.
  blurb: string
  questions: CustomerQuestion[]
}

// Part 6 is not questions: it is the customer choosing, for each platform they bought, GVCC's account or their own
// (docs/mockups/customer-questionnaire.html). It is shown only to a business that bought a platform.
export const ACCOUNTS_PART = {
  id: 6,
  title: 'Connect accounts',
  blurb: 'Where your posts and ads go',
} as const

export const CUSTOMER_PARTS: readonly CustomerPart[] = [
  {
    id: 1,
    title: 'Business',
    blurb: 'Used by every service you bought',
    questions: [
      {
        key: 'business_name',
        text: 'What is your business called?',
        why: 'It is the name every post, page and answer uses.',
        options: [],
        long: false,
        needed: true,
      },
      {
        key: 'what_they_sell',
        text: 'What do you sell, in a sentence or two?',
        why: 'Every agent starts from this, so keep it plain.',
        options: [],
        long: true,
        needed: true,
      },
    ],
  },
  {
    id: 2,
    title: 'Website and products',
    blurb: 'What we write about',
    questions: [
      {
        key: 'main_products',
        text: 'What are your main products or services?',
        why: 'It decides the topics, the pages and the posts we plan.',
        options: [],
        long: true,
        needed: true,
      },
      {
        key: 'certifications',
        text: 'Any certifications, awards or licences we can mention?',
        why: 'We only state what you give us here. Leave it empty if there is none.',
        options: [],
        long: true,
        needed: false,
      },
    ],
  },
  {
    id: 3,
    title: 'Who to reach',
    blurb: 'Used by every service you bought',
    questions: [
      {
        key: 'audiences',
        text: 'Who is your ideal customer?',
        why: 'It decides the topics, the words and the questions we check in AI answers.',
        options: [],
        long: true,
        needed: true,
      },
      {
        key: 'places_served',
        text: 'Which places do you serve?',
        why: 'Search and AI answers depend on the place. Used for SEO, GEO and ads.',
        options: [],
        long: false,
        needed: true,
      },
      {
        key: 'goals',
        text: 'What should a visitor do first?',
        why: 'Every post and ad ends with one clear next step, and we will not invent one.',
        options: ['Order online', 'Call us', 'Send an enquiry', 'Visit the shop'],
        long: false,
        needed: false,
      },
      {
        key: 'differentiators',
        text: 'What do you sell that no one else does?',
        why: 'Agents only state what you have confirmed as fact.',
        options: [],
        long: true,
        needed: false,
      },
    ],
  },
  {
    id: 4,
    title: 'Competitors',
    blurb: 'Who you are compared with',
    questions: [
      {
        key: 'competitors',
        text: 'Who are your main competitors?',
        why: 'We look at how they appear, so yours can be better. Names or websites, one per line.',
        options: [],
        long: true,
        needed: false,
      },
      {
        key: 'competitors_not_named',
        text: 'Is there anyone we must never name?',
        why: 'We will not mention them in any post, ad or answer.',
        options: [],
        long: false,
        needed: false,
      },
    ],
  },
  {
    id: 5,
    title: 'Voice and never-say',
    blurb: 'How you sound, and what you never say',
    questions: [
      {
        key: 'tone_of_voice',
        text: 'How should we sound?',
        why: 'It sets the tone of every post and page.',
        options: ['Warm and simple', 'Professional and precise', 'Playful', 'Premium and calm'],
        long: false,
        needed: false,
      },
      {
        key: 'never_say',
        text: 'Is there anything we must never say or promise?',
        why: 'It becomes a rule every agent follows and every post is checked against.',
        options: [],
        long: true,
        needed: false,
      },
      {
        key: 'pause_dates',
        text: 'Are there dates we should not post (a closure, a mourning day)?',
        why: 'We leave those days empty.',
        options: [],
        long: false,
        needed: false,
      },
    ],
  },
]

export const CUSTOMER_QUESTIONS: readonly CustomerQuestion[] = CUSTOMER_PARTS.flatMap((p) => p.questions)
export const partOfKey = (key: string): number | null =>
  CUSTOMER_PARTS.find((p) => p.questions.some((q) => q.key === key))?.id ?? null
