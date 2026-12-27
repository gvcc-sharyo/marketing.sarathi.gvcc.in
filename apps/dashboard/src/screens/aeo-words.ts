// The plain words of "Answers we wrote for AI search". Short sentences, no jargon, no promise of a result.
import type { AnswersReply } from '../api/schemas'

type Batch = NonNullable<AnswersReply['batch']>

export const ANSWERS_TITLE = 'Answers we wrote for AI search'
export const ANSWERS_INTRO =
  'Each month we write a few short answers from the facts you confirmed, in a form that is easy to quote. We post nothing for you and change nothing on any website. You read each one, approve it, and put it where you want it yourself.'
export const ANSWERS_WORKING = 'We are writing this month’s answers now.'
export const ANSWERS_FAILED = 'We could not write this month’s answers. We will try again.'
export const ANSWERS_NONE =
  'No answers yet. They are written once your website check for the month has finished.'
export const ANSWERS_NOT_ON = 'Answers for AI search are not switched on yet. We will tell you when they are.'
export const TASKS_TITLE = 'Things you can do to be named on other sites'
export const TASKS_NOTE =
  'These are suggestions. We do not do them for you, and nothing is sent anywhere. No one can promise what an AI assistant will say.'
export const NEEDS_TITLE = 'To write more, we need you to tell us'
export const NEEDS_NOTE = 'Add the answer to your business details and we will use it next month.'
export const NEEDS_LINK = 'Open your business details'

export const SHAPE_WORD: Record<Batch['items'][number]['shape'], string> = {
  definition: 'A short explanation',
  facts_card: 'Quick facts',
  steps: 'Steps',
  comparison: 'A side by side',
  faq: 'Questions and answers',
}

export const TASK_WORD: Record<Batch['tasks'][number]['kind'], string> = {
  business_profile: 'Your profile',
  reviews: 'Reviews',
  directory: 'A listing',
  forum_answer: 'An answer on a forum',
  other: 'Something else',
}

// Where an item stands, in words the customer uses; null state is shown as waiting.
export function itemStateWord(state: string | null): {
  label: string
  kind: 'ok' | 'warn' | 'info' | 'danger'
} {
  switch (state) {
    case 'approved':
    case 'published':
      return { label: 'Approved: ready to use', kind: 'ok' }
    case 'rejected':
      return { label: 'Not approved', kind: 'danger' }
    case 'superseded':
    case 'invalidated':
    case 'withdrawn':
      return { label: 'Replaced or taken back', kind: 'warn' }
    default:
      return { label: 'Waiting for your approval', kind: 'info' }
  }
}

export function droppedLine(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? 'We set aside 1 answer we wrote because it did not pass our checks.'
    : `We set aside ${count} answers we wrote because they did not pass our checks.`
}

export function monthWord(month: string): string {
  const d = new Date(`${month}T00:00:00Z`)
  return d.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}
