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

// The owner's own picture or video for a post (docs/superpowers/specs/2026-12-14-own-picture-or-video-design.md).
export const OWN_BUTTON = 'Use my own picture or video'
export const OWN_INTRO =
  'A picture (up to 3 MB) or a video (MP4, MOV or WebM, up to 100 MB) of your own. The words stay as they are. The post is checked again, and you approve the new version before you post it. The platform does not look inside your file, so check it yourself.'
export const OWN_APPROVED =
  'This post is approved. Using your own file takes the approval back, and you approve the new version.'
export const OWN_NEED_FILE = 'Choose a picture or a video from your device first.'
export const OWN_TOO_LARGE = 'That file is larger than 100 MB. Save it smaller and choose it again.'
export const OWN_NEED_WORDS = 'Describe it in a sentence, for people who cannot see it.'
export const OWN_VIDEO_NOTE = 'Your own video, posted as it is.'
export const ownVideoOrigin =
  'Your own video. The platform did not look inside it; the words in it and what it shows are yours to check.'

export function ownMediaNotice(
  revision: { number: number; state: 'awaiting_approval' | 'check_failed'; failed: string[] },
  kind: 'picture' | 'video',
  tookBack: boolean,
): string {
  const what = kind === 'video' ? 'Your video is in place' : 'Your picture is in place'
  const back = tookBack ? ' The earlier approval was taken back.' : ''
  if (revision.state === 'awaiting_approval')
    return `${what}. Saved as version ${revision.number}. All checks passed.${back} Nothing is approved yet.`
  const why = revision.failed.length > 0 ? `: ${revision.failed.join(' ')}` : ''
  return `${what}. Saved as version ${revision.number}, but it needs your decision${why}${back}`
}
