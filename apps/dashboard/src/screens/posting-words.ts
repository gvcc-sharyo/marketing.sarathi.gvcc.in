// Plain words and times for posting an approved post by hand (docs/plans/2026-12-13-manual-posting.md). Times are
// India time on screen and an instant (ISO) in the core.

const IST_MS = 5.5 * 3_600_000

// "2026-12-13T18:40": the value a date-and-time field holds, for an instant, in India time.
export function istInputValue(now: number): string {
  return new Date(now + IST_MS).toISOString().slice(0, 16)
}

// The instant a date-and-time field value means (India time); null when it is not a date and time.
export function istInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const at = new Date(`${value}:00+05:30`)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

const when = (iso: string): string =>
  new Date(iso)
    .toLocaleString('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
    .replace(',', '')
    .replace(/\s(am|pm)$/i, (m) => m.toLowerCase())

export const postedLine = (iso: string): string => `Posted on ${when(iso)}`

// "Mon 14 Dec" for a plain date (YYYY-MM-DD).
export function plannedDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
}

export const LATE_NOTE = 'The day for this one has passed. Post it when you can.'

export const READY_TITLE = 'Ready to post'
export const READY_INTRO =
  'Nothing is sent for you. Download the picture, copy the caption and post it yourself.'
export const LINK_HINT =
  'Instagram does not make a link in a caption clickable. Put it in your bio or a link sticker.'

export const LINK_PROBLEM = 'The link must start with https:// and have no spaces.'
export const TIME_PROBLEM = 'Give the date and the time you posted it.'

// What a refusal of marking means to the person; the core's own sentence is kept for the ones it words itself.
export const POSTED_AS_SENT = new Set([
  'posted_in_future',
  'posted_before_approval',
  'not_approved',
  'already_posted',
  'not_posted',
  'not_a_post',
])

// The channel a post is for, read from its title ("Instagram post: ..."), as the core reads it; '' when unknown.
export function channelOfTitle(title: string | undefined): string {
  const at = (title ?? '').indexOf(' post: ')
  return at > 0 ? (title ?? '').slice(0, at) : ''
}

// The size the picture was drawn for: portrait (4:5) when it was drawn that way, else square.
export const pictureSize = (aspect: 'square' | 'portrait' | undefined): string =>
  aspect === 'portrait' ? '1080 by 1350, the tall 4:5 shape' : '1080 by 1080, square'
