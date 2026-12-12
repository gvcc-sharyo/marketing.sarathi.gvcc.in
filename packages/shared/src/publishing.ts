import { z } from 'zod'

// The pure rules of publishing (milestone 15): which platform a channel is, the limits of a platform, the links that are
// tagged by code, the text that is sent (assembled by code from the approved version, never written by a model), the
// time a post goes out, the frozen command, and what a send or a search can answer. No clock, no network, no database.

export const PLATFORMS = ['instagram', 'facebook', 'linkedin', 'youtube'] as const
export type Platform = (typeof PLATFORMS)[number]

// The platforms that have an adapter in this milestone. YouTube waits for video.
export const ADAPTER_PLATFORMS = ['instagram', 'facebook', 'linkedin'] as const
export type AdapterPlatform = (typeof ADAPTER_PLATFORMS)[number]
export const hasAdapter = (platform: Platform): platform is AdapterPlatform =>
  (ADAPTER_PLATFORMS as readonly string[]).includes(platform)

// A channel is a free lower-case word from the brief ("instagram"); a name with no platform is null.
export function platformOfChannel(channel: string): Platform | null {
  const word = channel.trim().toLowerCase()
  return (PLATFORMS as readonly string[]).includes(word) ? (word as Platform) : null
}

export const PLATFORM_NAMES: Record<Platform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
}

export interface PlatformRule {
  captionLimit: number
  hashtagCap: number
  // width / height of a picture the platform takes
  aspectMin: number
  aspectMax: number
  imageBytesMax: number
  postsPerDay: number
}
// From the platforms' public documentation, kept low where unsure (R156).
export const PLATFORM_RULES: Record<AdapterPlatform, PlatformRule> = {
  instagram: {
    captionLimit: 2200,
    hashtagCap: 30,
    aspectMin: 0.8,
    aspectMax: 1.91,
    imageBytesMax: 8 * 1024 * 1024,
    postsPerDay: 25,
  },
  facebook: {
    captionLimit: 5000,
    hashtagCap: 30,
    aspectMin: 0.5,
    aspectMax: 2,
    imageBytesMax: 8 * 1024 * 1024,
    postsPerDay: 25,
  },
  linkedin: {
    captionLimit: 3000,
    hashtagCap: 30,
    aspectMin: 0.4,
    aspectMax: 2.4,
    imageBytesMax: 8 * 1024 * 1024,
    postsPerDay: 20,
  },
}

// ---- Send counts and delays (R158). A change is a one-line change here.
export const NOT_SENT_DELAYS_MINUTES = [1, 5, 15, 60] as const
export const FIND_DELAYS_MINUTES = [1, 5, 15, 30, 60] as const
export const NOT_FOUND_GAP_MINUTES = 5
export const MAX_SENDS = 3
export const SUBMITTED_STALE_MINUTES = 2
export const DEFAULT_LEAD_MINUTES = 15

// ---- Links

export interface LinkTags {
  source: string
  campaign: string
  content: string
  medium?: string
}
export interface TaggedLink {
  original: string
  tagged: string
  approved: boolean
}

export const slugWords = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

// "aztek-organic-202612-<theme>": the brand, organic, the month of the week, the theme.
export function campaignOf(input: { brandSlug: string; weekStart: string; theme: string }): string {
  const [year, month] = input.weekStart.split('-')
  return [slugWords(input.brandSlug), 'organic', `${year}${month}`, slugWords(input.theme)]
    .filter((part) => part !== '')
    .join('-')
}

const LINK_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi
const TRAILING = /[.,;:!?)\]}'"]+$/

// Finds every link in a text, tags the ones on approved hosts (PRD 13.3: utm_source, utm_medium organic-social,
// utm_campaign, utm_content; any typed utm_ value is replaced) and reports the others untouched. Idempotent.
export function tagLinks(
  text: string,
  tags: LinkTags,
  isApproved: (host: string) => boolean,
): { text: string; links: TaggedLink[] } {
  const links: TaggedLink[] = []
  const out = text.replace(LINK_PATTERN, (found) => {
    const trailing = TRAILING.exec(found)?.[0] ?? ''
    const original = trailing ? found.slice(0, found.length - trailing.length) : found
    let url: URL
    try {
      url = new URL(/^www\./i.test(original) ? `https://${original}` : original)
    } catch {
      links.push({ original, tagged: original, approved: false })
      return found
    }
    const host = url.hostname.toLowerCase()
    if (!isApproved(host)) {
      links.push({ original, tagged: original, approved: false })
      return found
    }
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_')) url.searchParams.delete(key)
    }
    url.searchParams.set('utm_source', slugWords(tags.source))
    url.searchParams.set('utm_medium', tags.medium ?? 'organic-social')
    url.searchParams.set('utm_campaign', slugWords(tags.campaign))
    url.searchParams.set('utm_content', slugWords(tags.content))
    const tagged = url.toString()
    links.push({ original, tagged, approved: true })
    return tagged + trailing
  })
  return { text: out, links }
}

// ---- The text that is sent

export function assemblePostText(parts: {
  caption: string
  callToAction?: string | null
  hashtags?: readonly string[]
  link?: string | null
  disclosure?: string | null
}): string {
  const blocks: string[] = []
  const caption = parts.caption.trim()
  if (caption !== '') blocks.push(caption)
  const callToAction = (parts.callToAction ?? '').trim()
  const link = (parts.link ?? '').trim()
  const lead = [callToAction, link].filter((x) => x !== '')
  if (lead.length > 0) blocks.push(lead.join('\n'))
  const tags = (parts.hashtags ?? []).map((t) => t.trim()).filter((t) => t !== '')
  if (tags.length > 0) blocks.push(tags.join(' '))
  const disclosure = (parts.disclosure ?? '').trim()
  if (disclosure !== '') blocks.push(disclosure)
  return blocks.join('\n\n')
}

// ---- Time. India time is a fixed +05:30 with no daylight saving (R157).

const IST_MINUTES = 330
const MINUTE = 60_000

export function istTime(day: string, hhmm: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const [h, min] = hhmm.split(':').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 1, d, h, min) - IST_MINUTES * MINUTE)
}
// The India date (YYYY-MM-DD) and clock (HH:MM) of an instant.
export function istParts(at: Date): { day: string; time: string } {
  const shifted = new Date(at.getTime() + IST_MINUTES * MINUTE)
  const iso = shifted.toISOString()
  return { day: iso.slice(0, 10), time: iso.slice(11, 16) }
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// When a post goes out (plan O2): the slot's day at the brand's posting time; a post approved after that time is sent
// `leadMinutes` after approval (the undo window) if that is still the slot's day, and otherwise at the next posting
// time that is at least `leadMinutes` after approval.
export function publishAt(input: {
  day: string
  postTime: string
  approvedAt: Date
  leadMinutes?: number
}): Date {
  const earliest = new Date(input.approvedAt.getTime() + (input.leadMinutes ?? DEFAULT_LEAD_MINUTES) * MINUTE)
  const slot = istTime(input.day, input.postTime)
  if (slot.getTime() >= earliest.getTime()) return slot
  const earliestIst = istParts(earliest)
  if (earliestIst.day === input.day) return earliest
  const candidate = istTime(earliestIst.day, input.postTime)
  return candidate.getTime() >= earliest.getTime()
    ? candidate
    : istTime(addDays(earliestIst.day, 1), input.postTime)
}

// A post still unsent this long after its time is held as late (O2).
export const isLate = (scheduledAt: Date, now: Date, limitMinutes: number): boolean =>
  now.getTime() - scheduledAt.getTime() > limitMinutes * MINUTE

// ---- The frozen command (R147)

export const mediaRefSchema = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  mime: z.enum(['image/png', 'image/jpeg']),
  byteLength: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})

export const preparedCommandSchema = z.strictObject({
  v: z.literal(1),
  platform: z.enum(PLATFORMS),
  text: z.string().min(1),
  altText: z.string(),
  media: mediaRefSchema.nullable(),
  versionId: z.uuid(),
  versionHash: z.string().min(1),
  itemId: z.uuid(),
  marker: z.string().min(1),
  links: z.array(z.strictObject({ original: z.string(), tagged: z.string(), approved: z.boolean() })),
  profileVersionId: z.uuid().nullable(),
  scheduledAt: z.string().min(1),
  approvedDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})
export type PreparedCommand = z.infer<typeof preparedCommandSchema>

// What a send answers. `not_sent` is certain: nothing left the building. `unknown` is any failure after the request left.
export type PublishOutcome =
  | { kind: 'accepted'; postId: string; url: string | null }
  | { kind: 'refused'; code: string; message: string }
  | { kind: 'not_sent'; code: string; retryAfterSeconds?: number }
  | { kind: 'auth_lost' }
  | { kind: 'unknown'; detail?: string }

// What a search for a post answers.
export type FindOutcome =
  | { kind: 'found'; postId: string; url: string | null }
  | { kind: 'not_found'; platformHealthy: boolean }
  | { kind: 'cannot_tell' }
  | { kind: 'auth_lost' }

// ---- Hold and cancel reasons (plain words are in the dashboard)

export const HOLD_REASONS = [
  'shadow',
  'kill_switch',
  'no_connection',
  'connection_lost',
  'not_live',
  'no_profile',
  'paused_day',
  'rate_limit',
  'late',
  'needs_hand',
  'first_post',
] as const
export type HoldReason = (typeof HOLD_REASONS)[number]
export const CANCEL_REASONS = [
  'version_changed',
  'checks_failed',
  'fact_changed',
  'taken_back',
  'slot_stopped',
  'shadow_ended',
] as const
export type CancelReason = (typeof CANCEL_REASONS)[number]
