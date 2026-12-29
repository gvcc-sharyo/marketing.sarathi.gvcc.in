import { ApiError } from '../api/client'
import type { IdeaItem } from '../api/schemas'

// The words of Ideas and scripts (docs/mockups/c-ideas.html), in one place.
export type Kind = IdeaItem['kind']

export const INTRO =
  'Ask for ideas, research and scripts before anything costly is made. This is included in your fee and never uses your AI credit. A video or picture is made only after you like the script and say yes to its cost.'

export const KINDS: { key: Kind; label: string }[] = [
  { key: 'ideas', label: 'Ideas' },
  { key: 'video_script', label: 'Video script' },
  { key: 'picture_post', label: 'Picture post' },
  { key: 'ad_words', label: 'Ad words' },
]
export const KIND_WORD: Record<Kind, string> = {
  ideas: 'Ideas',
  video_script: 'Video script',
  picture_post: 'Picture post',
  ad_words: 'Ad words',
}

export const PLACES: Record<Kind, { value: string; label: string }[]> = {
  ideas: [],
  video_script: [
    { value: 'instagram_reel', label: 'Instagram reel' },
    { value: 'facebook_video', label: 'Facebook video' },
    { value: 'youtube_short', label: 'YouTube short' },
  ],
  picture_post: [
    { value: 'instagram_post', label: 'Instagram post' },
    { value: 'facebook_post', label: 'Facebook post' },
    { value: 'linkedin_post', label: 'LinkedIn post' },
  ],
  ad_words: [
    { value: 'meta_ad', label: 'Meta ad (Instagram and Facebook)' },
    { value: 'linkedin_ad', label: 'LinkedIn ad' },
  ],
}
export const PLACE_WORD: Record<string, string> = Object.fromEntries(
  Object.values(PLACES)
    .flat()
    .map((p) => [p.value, p.label]),
)
export const LENGTHS = [15, 30, 60] as const

export const BRIEF_LABEL: Record<Kind, string> = {
  ideas: 'What should the ideas be about?',
  video_script: 'What do you want to promote?',
  picture_post: 'What should the post be about?',
  ad_words: 'What is the ad for?',
}
export const EXAMPLES: Record<Kind, string[]> = {
  ideas: [
    '10 post ideas for next month',
    'Ideas for a festival offer',
    'What could we post about our best seller?',
  ],
  video_script: ['A 15-second reel about our best seller', 'A short video that shows how it is made'],
  picture_post: ['A post about this week’s offer', 'A post that answers a question customers ask a lot'],
  ad_words: ['Ad words for a 15-day offer', 'An ad that brings people to our website'],
}

export const HOW_STEPS = [
  ['You ask, or an agent suggests', 'Agents also write scripts for the content they plan.'],
  ['The AI researches', 'The web for what is current in your field, and your own facts and rules.'],
  ['You read the script', 'Scene by scene: what is seen and what is said. Change anything.'],
  ['Make it, if you want', 'You see the price first. Nothing is spent until you say yes.'],
] as const

export const NOT_ON =
  'Ideas and scripts are not switched on yet. We will tell you when you can ask. Until then you can read what is here.'
export const WORKING =
  'Researching and writing. This takes a minute or two; you can leave this page and come back.'
export const CHECKED_LINE = 'Checked: no promised results, and nothing your rules rule out.'
export const FROM_AGENTS_EMPTY =
  'When your agents write scripts for next week’s plan, they will appear here for you to read.'
export const VIEWER_NOTE = 'You can read what was written. Only the owner and brand admins can ask.'

export const usageLine = (used: number, limit: number) =>
  `${used} of ${limit} requests used this month. Included in your fee.`

const WHEN = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Kolkata',
})
export const when = (iso: string): string => WHEN.format(new Date(iso)).replace(' at ', ', ')

// "30 seconds, Instagram reel", or just the place; nothing for ideas.
export function shapeLine(item: Pick<IdeaItem, 'kind' | 'place' | 'seconds'>): string {
  const place = item.place ? (PLACE_WORD[item.place] ?? item.place) : null
  const parts = [item.seconds ? `${item.seconds} seconds` : null, place].filter((p) => p !== null)
  return parts.join(', ')
}

export function stateWord(item: Pick<IdeaItem, 'state' | 'saved'>): string {
  if (item.state === 'working') return 'Working'
  if (item.state === 'failed') return 'Could not be written'
  return item.saved ? 'Saved' : 'Ready'
}

export function askProblem(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return 'The platform could not be reached. Try again.'
  if (error instanceof ApiError && error.status === 403) return 'Only the owner and brand admins can ask.'
  if (error instanceof ApiError && error.status === 409) return error.message
  if (error instanceof ApiError && error.status === 503) return error.message
  if (error instanceof ApiError && error.status === 400)
    return 'Check what you typed: say what it is for, in a few words.'
  return 'That could not be started. Try again in a moment.'
}

// The refusal of a self-serve business with no fact yet: its facts come from its own questionnaire, so the screen
// links there.
export function needsQuestionnaire(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.code !== 'facts_needed') return false
  const details = error.details as { questionnaire?: unknown } | null | undefined
  return details?.questionnaire === true
}

// A scene's last column: what is said or shown on screen.
export function sayWord(say: { mode: 'voice' | 'text' | 'none'; text: string }): string {
  if (say.mode === 'none') return 'Nothing is said'
  return say.mode === 'voice' ? `Voice: ${say.text}` : `On screen: ${say.text}`
}

// "How to make it" (docs/mockups/c-ideas.html): the ways a ready script can be made, with the price put first.
export const MAKE_TITLE = 'How to make it'
export const MAKE_SUB =
  'Make it sends the price to Approvals. Nothing is spent until a person approves it there.'
export const MAKE_BUTTON = 'Make it: see the price'
export const MADE_ALREADY = 'Made already.'
export const makeAnotherButton = (priceInr: number | null) =>
  priceInr === null ? 'Make another picture' : `Make another picture (${rupees(priceInr)})`
export const EDIT_BUTTON = 'Edit the script'
export const CHANGE_MARK = 'Change: '
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`
export const priceWord = (priceInr: number | null) =>
  priceInr === null ? 'Free' : `About ${rupees(priceInr)}`
// What a made post's note says about where the post stands now.
export const madePostWords = (postState: string | null): string =>
  postState === 'approved'
    ? 'The post was approved.'
    : postState === 'scheduled'
      ? 'The post was approved and is scheduled.'
      : postState === 'published'
        ? 'The post was posted.'
        : postState === 'rejected'
          ? 'The post was not approved.'
          : postState === 'check_failed'
            ? 'The post did not pass its checks. Open it to change it.'
            : postState === 'superseded' || postState === 'withdrawn' || postState === 'invalidated'
              ? 'The post has changed since. Open it to see where it stands.'
              : 'The post is waiting for your yes in Approvals.'
// A photo made with AI is made after the yes, by the platform's worker; the screen looks again until it is there.
export const PHOTO_BEING_MADE =
  'Your photo is being made. This usually takes a minute, and it is charged to your AI credit only when it arrives.'
export const estimateLine = (
  state: 'waiting' | 'approved' | 'declined' | 'made',
  amountInr: number,
  makeError: string | null = null,
  postState: string | null = null,
  method: string | null = null,
): string =>
  method === 'photo' && state === 'approved' && makeError === null
    ? PHOTO_BEING_MADE
    : state === 'waiting'
      ? `The price, ${rupees(amountInr)}, is waiting for a yes in Approvals.`
      : state === 'made'
        ? `Made for ${rupees(amountInr)}. ${madePostWords(postState)}`
        : state === 'approved'
          ? makeError === null
            ? `Approved at ${rupees(amountInr)}. It is charged to your AI credit when it is made, not before.`
            : `Approved at ${rupees(amountInr)}, but it was not made: ${makeError} Nothing is charged until it is made.`
          : `You said not now to ${rupees(amountInr)}. Ask again to put a new price in Approvals.`
export const makeProblem = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'The price could not be put in Approvals. Try again.'
