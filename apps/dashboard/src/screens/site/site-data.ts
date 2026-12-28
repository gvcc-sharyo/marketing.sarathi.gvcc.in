// The words and sample numbers of the public website (docs/mockups/site.html). The prices are the ones checkout
// charges (apps/core/test/site-prices.test.ts holds them equal); the example business and its figures are made up.

export type ServiceName = 'SEO' | 'AEO' | 'GEO'
export type Platform = 'Meta' | 'Google' | 'LinkedIn' | 'X'
export type ContentSource = 'own' | 'ai' | 'both'

export const GST_RATE = 0.18
export const CAMPAIGN_PRICE = 3500
export const CREDIT_PRICE = 6000

export const SERVICES: readonly { key: ServiceName; title: string; price: number; text: string }[] = [
  {
    key: 'SEO',
    title: 'SEO: show up on Google and Bing',
    price: 6000,
    text: 'A full audit of your site, the fixes in order of effect, keyword briefs and article drafts you approve, and a weekly report as a PDF.',
  },
  {
    key: 'AEO',
    title: 'AEO: be the answer people read first',
    price: 4000,
    text: 'Pages and snippets written so a search engine can lift your answer into the answer box, “people also ask” and voice results.',
  },
  {
    key: 'GEO',
    title: 'GEO: be named by AI assistants',
    price: 5000,
    text: 'Every week we ask an AI assistant the questions your buyers ask, and show whether you are named, whether your site is cited, and who is named instead. Today we check Claude; others follow.',
  },
]

export const PLATFORMS: readonly { key: Platform; label: string }[] = [
  { key: 'Meta', label: 'Meta: Instagram and Facebook' },
  { key: 'Google', label: 'Google: Search and YouTube' },
  { key: 'LinkedIn', label: 'LinkedIn' },
  { key: 'X', label: 'X' },
]

export interface OrderLine {
  label: string
  amount: number
}

// What the receipt shows: one line per chosen service, the campaigns for the chosen platforms, the AI credit, then
// tax on the sum.
export function orderLines(choice: {
  picked: Record<ServiceName, boolean>
  campaigns: boolean
  platformCount: number
  source: ContentSource
}): { lines: OrderLine[]; subtotal: number; gst: number; total: number } {
  const lines: OrderLine[] = []
  for (const s of SERVICES) if (choice.picked[s.key]) lines.push({ label: s.key, amount: s.price })
  if (choice.campaigns && choice.platformCount > 0) {
    lines.push({
      label: `Campaigns, ${choice.platformCount} ${choice.platformCount === 1 ? 'platform' : 'platforms'}`,
      amount: choice.platformCount * CAMPAIGN_PRICE,
    })
  }
  if (choice.source !== 'own') lines.push({ label: 'AI content credit', amount: CREDIT_PRICE })
  const subtotal = lines.reduce((sum, l) => sum + l.amount, 0)
  const gst = subtotal * GST_RATE
  return { lines, subtotal, gst, total: subtotal + gst }
}

// Rupees with Indian digit grouping (12,34,567), no decimals.
export function inr(n: number): string {
  const whole = String(Math.round(n))
  const last3 = whole.slice(-3)
  const rest = whole.slice(0, -3)
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3
  return `₹${grouped}`
}

export const AGENTS_AT_START = [
  {
    name: 'SEO Specialist',
    cost: 820,
    base: 'working',
    tasks: [
      'Reading your website: page 14 of 23',
      'Checking page speed on 6 pages',
      'Writing a keyword brief: organic vegetable box',
    ],
  },
  {
    name: 'Market Research',
    cost: 410,
    base: 'working',
    tasks: [
      'Asking an AI assistant question 4 of 10',
      'Comparing who is named instead of you',
      'Saving this week’s answers',
    ],
  },
  {
    name: 'Copywriter',
    cost: 1150,
    base: 'waiting',
    tasks: ['3 posts need your approval before anything goes out'],
  },
  {
    name: 'Graphic Designer',
    cost: 360,
    base: 'working',
    tasks: [
      'Making Thursday’s carousel in Canva',
      'Resizing 4 photos for LinkedIn',
      'Choosing colours from your brand kit',
    ],
  },
  {
    name: 'Compliance and Legal',
    cost: 140,
    base: 'working',
    tasks: ['Checking a claim against your confirmed facts', 'Checked 12 of 12 items today'],
  },
  {
    name: 'Agency Head',
    cost: 210,
    base: 'working',
    tasks: ['Planning next week from your approved plan', 'Assigning the 3 new posts'],
  },
] as const

export const TEAM: readonly (readonly [string, string])[] = [
  ['SEO Specialist', 'Audits your site and writes the keyword briefs.'],
  ['Market Research', 'Asks AI assistants your buyers’ questions each week.'],
  ['Copywriter', 'Writes captions and articles in your voice.'],
  ['Graphic Designer', 'Makes pictures and carousels from your brand kit.'],
  ['Compliance and Legal', 'Holds anything that promises a result or is not in your confirmed facts.'],
  ['Agency Head', 'Plans the week and keeps the others on your plan.'],
]

export const FAQ: readonly (readonly [string, string])[] = [
  [
    'Can I stop in the middle of a month?',
    'Yes. Pause one agent or service on Home or Agents, or stop everything with Stop all at the top of every screen. Work and publishing halt at once, nothing more is charged, and your plan, answers and uploads are kept. The refund rule is shown at checkout before you pay.',
  ],
  [
    'Who approves what gets posted?',
    'You do. Every post, ad and budget waits for your approval, and a hold is placed on anything that promises a result or is not in your confirmed facts.',
  ],
  [
    'Do you spend my advertising money?',
    'No. You connect your own ad accounts, set a monthly cap, and pay Meta, Google and the others directly. The cap and the spend show on your Spending screen.',
  ],
  [
    'What are AEO and GEO?',
    'AEO is being the answer a search engine lifts straight into the results. GEO is being named when someone asks an AI assistant. They need different work, so you can buy either or both.',
  ],
  [
    'Which platforms can you run campaigns on?',
    'Meta (Instagram and Facebook), Google (Search and YouTube), LinkedIn and X. TikTok and Pinterest come later.',
  ],
  [
    'Is the price final?',
    'Services are a fixed monthly price. AI content comes from a credit you top up, with an estimate before each batch. Ad spend is separate and capped by you. Tax is shown before you pay.',
  ],
  ['What languages do you work in?', 'English for now.'],
]
