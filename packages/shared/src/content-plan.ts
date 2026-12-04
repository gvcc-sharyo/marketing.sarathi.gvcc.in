import { z } from 'zod'
import { given } from './input-text.ts'
import type { StrategyBrief } from './strategy-brief.ts'

// One post of a week's plan: where, on which day, and what about. The core stores it as a plan slot.
export type PlanSlot = { channel: string; day: string; theme: string; topic: string }

// The slot as a job input carries it (the text came from the owner's brief, so it is only bounded).
export const planSlotSchema = z.strictObject({
  channel: given(80),
  day: z.iso.date(),
  theme: given(120),
  topic: given(200),
})

const DAY_MS = 86_400_000
const WORKDAYS = 5

function utcDay(date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date)
    throw new Error(`${date} is not a real date`)
  return ms / DAY_MS
}

// The plan for the week that starts on weekStart (a Monday): one slot per post of every channel in the brief's
// cadence. Pure: the same brief and week always give the same slots, so planning twice makes one plan.
//  - Days: a channel's posts are spread over Monday to Friday, the first on Tuesday.
//  - Themes: taken in turn from the brief's themes, carrying on from week to week (the week number counts).
//  - Topics: in turn inside the theme, each time the theme comes round.
export function planWeek(brief: Pick<StrategyBrief, 'cadence' | 'themes'>, weekStart: string): PlanSlot[] {
  const start = utcDay(weekStart)
  // 1970-01-01 was a Thursday, so day numbers 4, 11, ... (mod 7) are Mondays.
  if (((start % 7) + 7) % 7 !== 4) throw new Error(`${weekStart} is not a Monday`)
  const week = Math.floor((start - 4) / 7)

  const posts: { channel: string; offset: number; order: number }[] = []
  brief.cadence.forEach((entry, order) => {
    for (let i = 0; i < entry.postsPerWeek; i++)
      posts.push({
        channel: entry.channel,
        offset: (1 + Math.floor((i * WORKDAYS) / entry.postsPerWeek)) % WORKDAYS,
        order,
      })
  })
  // Earliest day first; on one day, the brief's channel order.
  posts.sort((a, b) => a.offset - b.offset || a.order - b.order)

  const themes = brief.themes
  return posts.map((post, k) => {
    const turn = week * posts.length + k
    const theme = themes[turn % themes.length]
    if (theme === undefined) throw new Error('the brief holds no theme')
    const topic = theme.topics[Math.floor(turn / themes.length) % theme.topics.length]
    if (topic === undefined) throw new Error('the theme holds no topic')
    const day = new Date((start + post.offset) * DAY_MS).toISOString().slice(0, 10)
    return { channel: post.channel, day, theme: theme.name, topic }
  })
}
