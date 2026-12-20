import { describe, expect, it } from 'vitest'
import {
  ideaAskSchema,
  parseTrendResult,
  trendAgainstInput,
  trendInputSchema,
  trendReplySchema,
  type TrendInput,
  type TrendReply,
} from '../src/index.ts'

const input = (over: Partial<TrendInput> = {}): TrendInput =>
  trendInputSchema.parse({
    today: '2026-12-20',
    kind: 'video_script',
    request: 'A Sankranti offer on our til-gud laddoo gift box, for families in Pune.',
    place: 'instagram_reel',
    seconds: 30,
    brandName: 'Greenleaf Foods',
    profile: [],
    facts: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        statement: 'The gift box holds 24 laddoos and costs 649 rupees.',
      },
    ],
    rules: [{ kind: 'forbidden_word', text: 'cheap' }],
    ...over,
  })

const scene = (from: number, to: number, over: Record<string, unknown> = {}) => ({
  from,
  to,
  see: 'Hands break a laddoo in half over a steel plate.',
  say: { mode: 'text', text: 'Made the way Aaji made it.' },
  ...over,
})

const script = (scenes = [scene(0, 10), scene(10, 20), scene(20, 30)], over: Record<string, unknown> = {}) =>
  trendReplySchema.parse({
    kind: 'video_script',
    found: ['Reels showing hands and food being made are what Pune sweet shops post in January.'],
    angle: 'Homemade taste, jaggery from the farm.',
    title: 'Sankranti gift box reel',
    scenes,
    caption: 'Sankranti tastes better with jaggery from our own farm.',
    hashtags: ['#MakarSankranti'],
    ...over,
  })

describe('what a customer may ask for', () => {
  it('takes ideas with no place and no length', () => {
    expect(ideaAskSchema.safeParse({ kind: 'ideas', brief: '10 post ideas for January' }).success).toBe(true)
  })
  it('needs a place and a length for a video script', () => {
    expect(ideaAskSchema.safeParse({ kind: 'video_script', brief: 'A gift box reel' }).success).toBe(false)
    expect(
      ideaAskSchema.safeParse({ kind: 'video_script', brief: 'A gift box reel', place: 'instagram_reel' })
        .success,
    ).toBe(false)
    expect(
      ideaAskSchema.safeParse({
        kind: 'video_script',
        brief: 'A gift box reel',
        place: 'instagram_reel',
        seconds: 30,
      }).success,
    ).toBe(true)
  })
  it('refuses a place that does not fit the kind, and a length for anything but a video', () => {
    expect(
      ideaAskSchema.safeParse({ kind: 'picture_post', brief: 'A gift box', place: 'meta_ad' }).success,
    ).toBe(false)
    expect(
      ideaAskSchema.safeParse({
        kind: 'picture_post',
        brief: 'A gift box',
        place: 'instagram_post',
        seconds: 15,
      }).success,
    ).toBe(false)
    expect(ideaAskSchema.safeParse({ kind: 'ideas', brief: 'Ideas', place: 'instagram_post' }).success).toBe(
      false,
    )
  })
  it('refuses a length that is not 15, 30 or 60', () => {
    expect(
      ideaAskSchema.safeParse({ kind: 'video_script', brief: 'A reel', place: 'instagram_reel', seconds: 20 })
        .success,
    ).toBe(false)
  })
})

describe('the checks on a reply', () => {
  it('passes a script that runs from 0 to the length asked for', () => {
    expect(trendAgainstInput(script(), input())).toEqual([])
  })
  it('accepts a script a second or two short of the length', () => {
    expect(trendAgainstInput(script([scene(0, 10), scene(10, 20), scene(20, 28)]), input())).toEqual([])
  })
  it('refuses a script that runs over, or far short', () => {
    expect(
      trendAgainstInput(script([scene(0, 10), scene(10, 20), scene(20, 40)]), input()).map((i) => i.path),
    ).toContain('scenes')
    expect(
      trendAgainstInput(script([scene(0, 5), scene(5, 10), scene(10, 15)]), input()).map((i) => i.path),
    ).toContain('scenes')
  })
  it('refuses scenes with a gap or an overlap', () => {
    const issues = trendAgainstInput(script([scene(0, 10), scene(12, 20), scene(20, 30)]), input())
    expect(issues.map((i) => i.path)).toContain('scenes.1.from')
  })
  it('refuses a line said with no words', () => {
    const issues = trendAgainstInput(
      script([scene(0, 10), scene(10, 20, { say: { mode: 'voice', text: '' } }), scene(20, 30)]),
      input(),
    )
    expect(issues.map((i) => i.path)).toContain('scenes.1.say')
  })
  it('refuses another kind than the one asked for', () => {
    const reply: TrendReply = trendReplySchema.parse({
      kind: 'ideas',
      found: ['People search for gift boxes in January.'],
      angle: 'Gifts',
      ideas: Array.from({ length: 5 }, (_, i) => ({ title: `Idea ${i}`, why: 'It fits the season.' })),
    })
    expect(trendAgainstInput(reply, input()).map((i) => i.path)).toContain('kind')
  })
  it('refuses a promised result and a guarantee', () => {
    const issues = trendAgainstInput(
      script(undefined, { caption: 'Guaranteed to sell out. 100% natural.' }),
      input(),
    )
    expect(issues.filter((i) => i.path === 'caption').length).toBeGreaterThan(0)
  })
  it('refuses a word the business has ruled out', () => {
    const issues = trendAgainstInput(script(undefined, { caption: 'A cheap gift for the family.' }), input())
    expect(issues.some((i) => i.message.includes('ruled out'))).toBe(true)
  })
})

describe('reading a stored result', () => {
  it('reads a reply with its sources and search count', () => {
    const stored = { ...script(), sources: [{ url: 'https://example.com/a', title: 'A page' }], searches: 3 }
    expect(parseTrendResult(stored)?.searches).toBe(3)
  })
  it('refuses a stored result without them, or with an unknown key', () => {
    expect(parseTrendResult(script())).toBeNull()
    expect(parseTrendResult({ ...script(), sources: [], searches: 1, extra: 1 })).toBeNull()
    expect(parseTrendResult(null)).toBeNull()
  })
})
