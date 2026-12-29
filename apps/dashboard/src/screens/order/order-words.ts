// The words of the ordering screens: what each service includes, as the mockups say it.

export const INCLUDES: Record<string, string[]> = {
  seo: [
    'Website audit and a fix list you can send to your developer',
    'The same check every month, with what changed',
    'The report downloadable as a PDF',
  ],
  aeo: [
    'Questions your buyers ask, and whether your site answers them',
    'Question-and-answer content and structured data to add',
  ],
  geo: [
    'About ten buyer questions, checked every month',
    'What to change so assistants name you',
    'Today we check Claude; other assistants are added as they become available',
  ],
}

export const SERVICE_LEAD: Record<string, string> = {
  seo: 'SEO: show up on Google and Bing',
  aeo: 'AEO: be the answer people read straight away',
  geo: 'GEO: be named by AI assistants',
}

export const SERVICE_SUB: Record<string, string> = {
  seo: 'An audit of your site and the fixes in order of effect, checked again every month.',
  aeo: 'Answer boxes, “people also ask” and voice answers: pages and snippets written so a search engine can lift your answer.',
  geo: 'We ask AI assistants the questions your buyers ask, every month, and show whether you are named and cited, and who is named instead.',
}

export const CHECKOUT_INCLUDES: Record<string, string> = {
  seo: 'Audit, fix list, monthly check and report',
  aeo: 'Answer-box content and structured data',
  geo: 'About 10 buyer questions checked every month in AI assistants',
  meta: 'Posts and ads on Instagram and Facebook',
  google: 'Search ads, and YouTube posts and ads',
  linkedin: 'Company page posts and ads',
  x: 'Posts and replies',
  content:
    'A one-time top-up for pictures made by AI tools. Lasts 12 months. You see the price before anything is made. Video making is not open yet.',
}

export const PLATFORMS = [
  {
    key: 'meta',
    name: 'Meta: Instagram and Facebook',
    sub: 'Posts, reels, stories and Meta ads from one connection.',
    organic: 'Organic posts',
    paid: 'Paid ads',
    note: 'You connect your Facebook page and Instagram business account after paying.',
  },
  {
    key: 'google',
    name: 'Google: Search ads and YouTube',
    sub: 'Search ads, and video ads and posts on YouTube.',
    organic: 'YouTube posts',
    paid: 'Paid ads',
    note: '',
  },
  {
    key: 'linkedin',
    name: 'LinkedIn',
    sub: 'Company page posts and LinkedIn ads for business buyers.',
    organic: 'Organic posts',
    paid: 'Paid ads',
    note: '',
  },
  {
    key: 'x',
    name: 'X (Twitter)',
    sub: 'Posts and replies. Paid ads need a verified X ads account.',
    organic: 'Organic posts',
    paid: 'Paid ads',
    note: '',
  },
] as const

// The same platforms while paid ads are not on sale: posts only.
export const POSTS_ONLY: Record<string, { name: string; sub: string; includes: string }> = {
  meta: {
    name: 'Meta: Instagram and Facebook',
    sub: 'Posts, reels and stories from one connection.',
    includes: 'Posts on Instagram and Facebook',
  },
  google: {
    name: 'Google: YouTube',
    sub: 'Posts on YouTube. Video making is not open yet, so you upload your own videos.',
    includes: 'Posts on YouTube',
  },
  linkedin: {
    name: 'LinkedIn',
    sub: 'Company page posts for business buyers.',
    includes: 'Company page posts',
  },
  x: { name: 'X (Twitter)', sub: 'Posts and replies.', includes: 'Posts and replies' },
}

export const PLATFORM_SHORT: Record<string, string> = {
  meta: 'Meta',
  google: 'Google',
  linkedin: 'LinkedIn',
  x: 'X',
}

export const TOOLS = [
  {
    key: 'canva',
    name: 'Canva',
    good: 'Branded designs, carousels, thumbnails',
    cost: 'about ₹30 per design',
  },
  {
    key: 'runway',
    name: 'Runway',
    good: 'Short product and lifestyle videos',
    cost: 'about ₹150 per 10-second clip',
  },
  {
    key: 'higgsfield',
    name: 'Higgsfield',
    good: 'AI images, video effects and presenter videos',
    cost: 'about ₹25 per image, ₹250 per clip',
  },
] as const

export const CONTENT_SOURCES = [
  {
    key: 'own',
    name: 'I will upload my own',
    text: 'Your photos and videos. We write the words, check them and fit them to each platform.',
  },
  {
    key: 'ai',
    name: 'Make it with AI',
    text: 'Designs and pictures made by AI tools. You see the price first. Video making is not open yet.',
  },
  { key: 'both', name: 'Both', text: 'Your own first. AI fills the gaps, so the calendar is never empty.' },
] as const

export const CONTENT_WORDS: Record<string, string> = {
  own: 'your own pictures and videos',
  ai: 'made with AI tools',
  both: 'both, your own first',
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 2026-12-16 as 16 Dec 2026; anything else as it came.
export function longDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : iso
}

// The same day next month, in India, from now: "18 Jan 2027". Used for "next payment due on" (nothing renews by
// itself: the customer pays for each month).
export function renewalDay(now: Date = new Date()): string {
  const india = new Date(now.getTime() + 5.5 * 3_600_000)
  const next = new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth() + 1, 1))
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()
  next.setUTCDate(Math.min(india.getUTCDate(), lastDay))
  return longDay(next.toISOString().slice(0, 10))
}

// A day and the time in India (UTC+5:30): "16 Dec 2026, 20:01".
export function dayAndTime(iso: string): string {
  const india = new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString()
  return `${longDay(india.slice(0, 10))}, ${india.slice(11, 16)}`
}

// "Instagram, Facebook and LinkedIn" for the platforms bought; Meta is two names.
export function platformNames(keys: string[]): string {
  const names = keys.flatMap((k) =>
    k === 'meta'
      ? ['Instagram', 'Facebook']
      : k === 'google'
        ? ['Google']
        : k === 'linkedin'
          ? ['LinkedIn']
          : k === 'x'
            ? ['X']
            : [],
  )
  if (names.length === 0) return 'Your social and ad accounts'
  if (names.length === 1) return names[0]!
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
