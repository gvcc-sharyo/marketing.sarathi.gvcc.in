import { ApiError } from '../api/client'

// Plain words for the content plan: what each state of a slot is called, the channels, the days, and what a
// refused plan means. No internal name reaches the screen.

export const SLOT_STATES: Record<string, { label: string; tone: string }> = {
  planned: { label: 'Planned', tone: '' },
  in_production: { label: 'Being written', tone: 'info' },
  awaiting_approval: { label: 'Waiting for you', tone: 'warn' },
  approved: { label: 'Ready to post', tone: 'ok' },
  posted: { label: 'Posted', tone: 'ok' },
  needs_decision: { label: 'Needs your decision', tone: 'danger' },
  stopped: { label: 'Stopped', tone: 'danger' },
  held: { label: 'Held by the kill switch', tone: 'danger' },
  rejected: { label: 'Not approved', tone: 'danger' },
}

const CHANNELS: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  x: 'X',
  whatsapp: 'WhatsApp',
}

export function channelName(channel: string): string {
  return CHANNELS[channel] ?? channel.charAt(0).toUpperCase() + channel.slice(1).replace(/_/g, ' ')
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

// "2026-12-07" reads "Monday 7 December"; the date has no time zone, so it is read as the calendar day it names.
export function dayName(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  if (!y || !m || !d) return day
  const date = new Date(Date.UTC(y, m - 1, d))
  return `${WEEKDAYS[date.getUTCDay()]} ${d} ${MONTHS[m - 1]}`
}

export function weekName(weekStart: string): string {
  const [y, m, d] = weekStart.split('-').map(Number)
  if (!y || !m || !d) return weekStart
  return `Week of ${d} ${MONTHS[m - 1]} ${y}`
}

export function plannedMessage(slots: number, already: boolean, restarted = 0): string {
  if (restarted > 0)
    return restarted === 1 ? '1 post is being written again.' : `${restarted} posts are being written again.`
  if (already) return 'That week was already planned. Nothing new was added.'
  return `The week is planned: ${slots} ${slots === 1 ? 'post' : 'posts'}.`
}

export function plannedAgainMessage(slots: number, note: string | null): string {
  const said = `The week is planned again: ${slots} new ${slots === 1 ? 'post' : 'posts'}. The stopped ones stay as they were.`
  return note ? `${said} ${note}` : said
}

// The core's refusals to plan are already in plain words; they are shown as sent.
const SHOWN_AS_SENT = new Set([
  'no_brief',
  'brand_stopped',
  'brand_not_active',
  'facts_needed',
  'agent_unavailable',
  'queue_busy',
  'week_start_invalid',
  'week_paused',
  'not_replannable',
  'no_new_topics',
])

export function planProblem(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'The platform could not be reached. Try again.'
    if (error.status === 403) return 'Only the platform owner can plan the week.'
    if (SHOWN_AS_SENT.has(error.code) && error.message) return error.message
  }
  return 'The week could not be planned. Try again in a moment.'
}

export function planAgainProblem(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return 'The platform could not be reached. Try again.'
  if (error instanceof ApiError && error.status === 403)
    return 'Only the platform owner can plan the week again.'
  if (error instanceof ApiError && SHOWN_AS_SENT.has(error.code) && error.message) return error.message
  return 'The week could not be planned again. Try again in a moment.'
}

export function switchProblem(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return 'The platform could not be reached. Try again.'
  if (error instanceof ApiError && error.status === 403) return 'Only the platform owner can change this.'
  return 'That could not be changed. Try again in a moment.'
}

// ---------- the calendar ----------

export const NOTHING_THIS_WEEK =
  'Nothing is planned for this week. Press Plan next week, or switch on planning by itself.'
// The buttons are the platform owner's: nobody else is told to press one.
export const NOTHING_THIS_WEEK_VIEWER = 'Nothing is planned for this week yet.'
export const NOTHING_THIS_DAY = 'Nothing planned.'
export const PUBLISHING_LEGEND =
  'Posts are posted by hand for now: open a post that is ready to post, then press "I posted it". It shows here as Posted.'

// What stopping this slot does to the post in it, said before anything happens.
export function stopQuestion(state: string): string {
  switch (state) {
    case 'awaiting_approval':
      return 'The post waiting for you will be closed. Nothing has been sent.'
    case 'approved':
      return 'The approved post will be closed and your approval taken back. If you already marked it as posted, this is refused.'
    case 'in_production':
      return 'The writer is asked to stop, and whatever it still makes is thrown away.'
    default:
      return 'Nothing will be written for this slot until the owner writes it again.'
  }
}

// The core words each refusal of a stop, move or restart itself; they are shown as sent.
const CALENDAR_AS_SENT = new Set([
  'day_outside_week',
  'day_in_past',
  'slot_clash',
  'slot_stopped',
  'already_sent',
  'not_stoppable',
  'not_stopped',
  'week_passed',
  'slot_busy',
  'brand_stopped',
  // The other ways starting the writer again can be refused (the core words each in plain terms).
  'agent_unavailable',
  'facts_needed',
  'queue_busy',
])

export function slotProblem(error: unknown, what: 'move' | 'stop' | 'restart'): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'The platform could not be reached. Try again.'
    if (error.status === 403)
      return what === 'restart'
        ? 'Only the platform owner can write a stopped slot again.'
        : 'You may not change this slot.'
    if (CALENDAR_AS_SENT.has(error.code) && error.message) return error.message
    if (error.status === 404) return 'That slot is not there any more. The calendar is up to date now.'
  }
  return what === 'move'
    ? 'The slot could not be moved. Try again in a moment.'
    : what === 'stop'
      ? 'The slot could not be stopped. Try again in a moment.'
      : 'The slot could not be written again. Try again in a moment.'
}
