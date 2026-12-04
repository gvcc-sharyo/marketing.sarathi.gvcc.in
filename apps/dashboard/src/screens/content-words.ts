import { ApiError } from '../api/client'

// Plain words for the content plan: what each state of a slot is called, the channels, the days, and what a
// refused plan means. No internal name reaches the screen.

export const SLOT_STATES: Record<string, { label: string; tone: string }> = {
  planned: { label: 'Planned', tone: '' },
  in_production: { label: 'Being written', tone: 'info' },
  awaiting_approval: { label: 'Waiting for you', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  needs_decision: { label: 'Needs your decision', tone: 'danger' },
  stopped: { label: 'Stopped', tone: 'danger' },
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

export const NOTHING_PLANNED = 'Nothing is planned yet. Plan the week and the agents will write it.'

export function plannedMessage(slots: number, already: boolean, restarted = 0): string {
  if (restarted > 0)
    return restarted === 1 ? '1 post is being written again.' : `${restarted} posts are being written again.`
  if (already) return 'That week was already planned. Nothing new was added.'
  return `The week is planned: ${slots} ${slots === 1 ? 'post' : 'posts'}.`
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
])

export function planProblem(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'The platform could not be reached. Try again.'
    if (error.status === 403) return 'Only the platform owner can plan the week.'
    if (SHOWN_AS_SENT.has(error.code) && error.message) return error.message
  }
  return 'The week could not be planned. Try again in a moment.'
}

export function switchProblem(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return 'The platform could not be reached. Try again.'
  if (error instanceof ApiError && error.status === 403) return 'Only the platform owner can change this.'
  return 'That could not be changed. Try again in a moment.'
}
