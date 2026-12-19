// (The dashboard does not depend on @mkt/shared, R33; this is its own.) What the owner needs to post an approved post by hand (docs/plans/2026-12-13-manual-posting.md): the whole text to
// paste, the link if the post has one, and the steps. Pure words; nothing here sends anything anywhere.

export interface ReadyPayload {
  caption?: string
  call_to_action?: string
  hashtags?: string[]
  links?: Array<{ url: string; role?: string }>
}

const clean = (tag: string): string => tag.trim().replace(/^#+/, '').trim()

// The caption, then the call to action (unless the caption already holds it), then the hashtags on one line: exactly
// what the approval covered, in the order a person pastes it.
export function postCopyText(payload: ReadyPayload): string {
  const caption = (payload.caption ?? '').trim()
  const cta = (payload.call_to_action ?? '').trim()
  const tags = (payload.hashtags ?? [])
    .map(clean)
    .filter((tag) => tag !== '')
    .map((tag) => `#${tag}`)
  const parts: string[] = []
  if (caption !== '') parts.push(caption)
  const held = cta !== '' && caption.toLowerCase().includes(cta.toLowerCase().replace(/[.!]+$/, ''))
  if (cta !== '' && !held) parts.push(cta)
  if (tags.length > 0) parts.push(tags.join(' '))
  return parts.join('\n\n')
}

const ADDRESS = /(?:https:\/\/|http:\/\/|www\.)[^\s<>"')\]]+/gi

const tidy = (found: string): string => {
  const trimmed = found.replace(/[.,;:!?]+$/, '')
  return trimmed.toLowerCase().startsWith('www.') ? `https://${trimmed}` : trimmed
}

// The link of a post (R174): the first web address it carries, else the one address in its words; two different
// addresses mean no link (the checks already ask for one thing only). Only http and https addresses count.
export function postLinkOf(payload: ReadyPayload): string | null {
  for (const link of payload.links ?? []) {
    if (/^https?:\/\/[^\s]+$/i.test(link.url)) return link.url
  }
  const found = new Set(
    [payload.caption ?? '', payload.call_to_action ?? '']
      .flatMap((text) => [...text.matchAll(ADDRESS)])
      .map((m) => tidy(m[0])),
  )
  const only = [...found]
  return only.length === 1 ? (only[0] ?? null) : null
}

const CHANNEL_NAMES: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  x: 'X',
  whatsapp: 'WhatsApp',
}

export function channelLabel(channel: string): string {
  const key = channel.trim().toLowerCase()
  if (key === '') return 'the channel'
  return CHANNEL_NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ')
}

// Three plain steps, with the channel's name.
export function postingSteps(channel: string, video = false): [string, string, string] {
  const name = channelLabel(channel)
  return [
    `Open ${name} and start a new post.`,
    video ? 'Upload the video you downloaded.' : 'Upload the picture you downloaded.',
    'Paste the caption you copied, then post it.',
  ]
}
