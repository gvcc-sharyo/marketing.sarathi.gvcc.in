// Plain words for the Approvals page. The page is the owner's one place to say yes: what a yes covers, what
// happened after it, and what is not a post.

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const TITLE = 'Approvals'
export const INTRO =
  'Nothing is posted, bought or made until you say yes. Each yes covers exactly what you see.'

export const READY_TITLE = 'Posts ready to go'
export const READY_SUB = 'Each one passed every check. Approve them together, or open one to read it first.'
export const NEEDS_TITLE = 'Needs a look'
export const NEEDS_SUB = 'These cannot be approved with one tap. Open one to read it and decide.'
export const MONEY_TITLE = 'Decisions about money'
export const MONEY_SUB = 'These spend money, so each one needs its own yes.'
export const MONEY_EMPTY = 'No money decisions are waiting.'

export const EMPTY_TITLE = 'Nothing is waiting for approval'
export const EMPTY_TEXT = 'New posts appear here after the weekly plan is written and checked.'

export const PASSED = 'Checks passed'
export const AFTER_COMMENT = 'New version after your comment'
export const VIDEO_NOTE = 'Open it and watch it before you approve.'
export const FINISHED_NOTE = 'Check the words in the picture yourself.'

export const approveButton = (n: number): string =>
  n === 0 ? 'Select posts to approve' : `Approve ${plural(n, 'post', 'posts')}`

// Said after a yes: where the posts went, and that it can be taken back. Posting is by hand, so nothing is "scheduled".
export function approvedLine(n: number): string {
  return `${n} ${n === 1 ? 'post is' : 'posts are'} approved. ${n === 1 ? 'It appears' : 'They appear'} under Ready to post on Home, on the days shown. You can take ${n === 1 ? 'it' : 'them'} back until ${n === 1 ? 'it is' : 'they are'} marked as posted.`
}

export const UNDO_FAILED = 'could not be taken back'

export function leftLine(n: number): string {
  return `${plural(n, 'post was', 'posts were')} left for you to look at:`
}

export function moreLine(n: number): string {
  return `${n} more ${n === 1 ? 'is' : 'are'} waiting. Approve these and ${n === 1 ? 'it' : 'they'} will appear here.`
}

// Where a post's picture came from, in the owner's words.
export function sourceOf(card: { video: boolean; finished: boolean; picture: string | null }): string {
  if (card.video) return 'your own video'
  if (card.finished) return 'your own picture'
  if (card.picture) return 'picture made for you'
  return 'no picture yet'
}
