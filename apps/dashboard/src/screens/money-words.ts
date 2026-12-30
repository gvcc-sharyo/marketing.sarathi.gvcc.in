import { ApiError } from '../api/client'
import { formatRupees } from './customer-words'

// The words of a money decision (docs/mockups/c-approvals.html): the price, where it comes from, and what a yes does.
export const NOT_ALLOWED = 'Only a business admin decides about money. Ask one to open this page.'
export const NOT_NOW = 'Not now'
export const approvePrice = (amountInrMicros: string): string => `Approve ${formatRupees(amountInrMicros)}`
export const APPROVE_CHANGE = 'Approve the change'
export const SCRIPT_LINK = 'Script'
export const creditLine = (credit: { leftInrMicros: string; balanceInrMicros: string } | null): string => {
  if (credit === null) return 'Your order has no AI credit.'
  // The month's limit is mentioned only where it is the tighter of the two.
  const left =
    BigInt(credit.leftInrMicros) < BigInt(credit.balanceInrMicros)
      ? `${formatRupees(credit.balanceInrMicros)} left, and ${formatRupees(credit.leftInrMicros)} more this month within your limit`
      : `${formatRupees(credit.balanceInrMicros)} left`
  return `From your AI credit (${left}). It is charged when it is made, not before.`
}

const PLATFORM: Record<string, string> = { meta: 'Meta', google: 'Google', linkedin: 'LinkedIn', x: 'X' }
export const platformWord = (key: string): string => PLATFORM[key] ?? key
export const moveTitle = (from: string, to: string, amountInr: number): string =>
  `Move ₹${amountInr.toLocaleString('en-IN')} of ad cap from ${platformWord(from)} to ${platformWord(to)}`
export const moveSub =
  'Both monthly caps change, and the two together stay the same. You can change them again on Spending.'

export const decidedLine = (state: 'approved' | 'declined', what: 'price' | 'move'): string =>
  state === 'approved'
    ? what === 'price'
      ? 'Approved. Nothing is charged until it is made.'
      : 'Done. The two ad caps are changed.'
    : 'Not now. Nothing changed.'
// A yes on a picture post makes it at once (the platform's own picture maker); making it can fail and be tried again.
export const MADE_LINE = 'Made. The post is waiting for your yes in Approvals.'
export const OPEN_POST = 'Open the post'
export const NOT_MADE_LINE = 'Approved, but it was not made yet. Nothing is charged.'
export const TRY_AGAIN = 'Try again'
export const NOT_MADE_TITLE = 'Approved, not made yet'
export const notMadeLine = (makeError: string): string => `${makeError} Nothing is charged until it is made.`
export const decideProblem = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'That did not go through. Try again.'
