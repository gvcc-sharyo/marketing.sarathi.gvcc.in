import { ApiError } from '../api/client'

// Plain words for the Today block on Home and for the post review's undo and edit. No code, id or internal name
// reaches the screen: the core's own sentences are shown as sent, everything else is one of these.

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function waitingLine(n: number): string {
  return `${n} ${n === 1 ? 'post is' : 'posts are'} waiting for you`
}

export function moreLine(n: number): string {
  return `${n} more ${n === 1 ? 'is' : 'are'} waiting. Open the inbox to see ${n === 1 ? 'it' : 'them'}.`
}

export const PASSED = 'Passed all checks'
export const needsDecision = (reason: string | null): string =>
  reason ? `Needs your decision: ${reason}` : 'Needs your decision'

export const ALL_APPROVED = 'Everything on this list is approved.'

export const bulkButton = (n: number): string => `Approve all that passed (${n})`
export const bulkQuestion = (n: number): string => `Approve these ${plural(n, 'post', 'posts')}?`
export const bulkYes = (n: number): string => `Yes, approve these ${n}`
export const BULK_HINT =
  'Each post is approved exactly as you see it here, with its whole text, hashtags and call to action. Anything that changed since is left for you.'
export const SHOW_TEXT = 'Show text'
export const HIDE_TEXT = 'Hide text'
// More posts than this are listed by title, with their text on request (the cards above hold all of it).
export const BULK_TEXT_MAX = 3

export function skippedLine(n: number): string {
  return `${plural(n, 'post was', 'posts were')} left for you to look at:`
}

export function emptyBeingWritten(n: number): string {
  return `Nothing is waiting for you yet. ${plural(n, 'post is', 'posts are')} being written; they appear here when the checks pass.`
}
export const EMPTY_NO_PLAN =
  'Nothing is planned for the coming week. Press Plan next week, or switch on planning by itself.'
export const EMPTY_NO_PLAN_VIEWER = 'Nothing is planned for the coming week.'
export const EMPTY_IDLE =
  'Nothing is waiting for you. New posts appear here after the weekly plan is written and checked.'

export const CHANGED_SINCE = 'It changed since you saw it. The list is up to date now.'
export const UNDO_HINT = 'It is now in Ready to post. You can take this back until you mark it as posted.'

export const READY_HEADING = 'Ready to post'
export const READY_SUB = 'Approved and waiting for you to post it by hand.'
export const POSTED_HEADING = 'Posted lately'
export const readyMoreLine = (n: number): string =>
  `${n} more ${n === 1 ? 'is' : 'are'} ready. Open the inbox to see ${n === 1 ? 'it' : 'them'}.`

// What a refused or failed write means to the person; the core's own plain sentence is kept for a refusal it
// words itself (undo and the edit), and a lost connection is said as such.
const SHOWN_AS_SENT = new Set([
  'cannot_undo',
  'not_editable',
  'not_a_post',
  'payload_rejected',
  'use_post_edit',
])

export function todayProblem(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'The platform could not be reached. Try again.'
    if (error.status === 403) return 'You may not do that for this brand.'
    if (SHOWN_AS_SENT.has(error.code) && error.message) return error.message
  }
  return 'That did not work. Try again in a moment.'
}
