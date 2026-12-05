import type { PostVariant } from '@mkt/shared'
import { describe, expect, it } from 'vitest'
import { failedChecks, postChecks } from '../src/content/post-checks.ts'

const FACT = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

const variant = (over: Partial<PostVariant> = {}): PostVariant => ({
  caption: 'Open since 2019, and still coating cars with care.',
  hashtags: ['ceramic'],
  callToAction: 'Book a fitting',
  factIds: [FACT],
  visual: { headline: 'Open since 2019', subline: null },
  ...over,
})
const ctx = (
  over: { active?: string[]; rules?: { kind: string; text: string }[]; captionLimit?: number } = {},
) => ({
  activeFactIds: new Set(over.active ?? [FACT]),
  rules: over.rules ?? [],
  captionLimit: over.captionLimit ?? 2200,
})
const names = (checks: ReturnType<typeof postChecks>) => failedChecks(checks).map((c) => c.name)

describe('postChecks', () => {
  it('passes a clean variant on all four checks', () => {
    const checks = postChecks(variant(), ctx())
    expect(checks.map((c) => c.name)).toEqual([
      'facts_current',
      'forbidden_list',
      'one_call_to_action',
      'format_complete',
    ])
    expect(failedChecks(checks)).toEqual([])
  })

  it('fails facts_current when a cited fact is not in force', () => {
    const checks = postChecks(variant({ factIds: [FACT, OTHER] }), ctx())
    expect(names(checks)).toEqual(['facts_current'])
    expect(failedChecks(checks)[0]!.reason).toMatch(/no longer/)
  })

  it('fails forbidden_list on a forbidden word, claim, topic or competitor, whole word, any case', () => {
    const rules = [{ kind: 'forbidden_word', text: 'Cheapest' }]
    expect(names(postChecks(variant({ caption: 'The CHEAPEST coating in town.' }), ctx({ rules })))).toEqual([
      'forbidden_list',
    ])
    expect(names(postChecks(variant({ hashtags: ['cheapest'] }), ctx({ rules })))).toEqual(['forbidden_list'])
    expect(
      names(postChecks(variant({ visual: { headline: 'Cheapest', subline: null } }), ctx({ rules }))),
    ).toEqual(['forbidden_list'])
    // Not a whole word.
    expect(names(postChecks(variant({ caption: 'Cheapestness is not a word.' }), ctx({ rules })))).toEqual([])
    for (const kind of ['forbidden_claim', 'forbidden_topic', 'competitor_not_named'])
      expect(
        names(
          postChecks(
            variant({ caption: 'About Rival Coats today' }),
            ctx({ rules: [{ kind, text: 'rival coats' }] }),
          ),
        ),
      ).toEqual(['forbidden_list'])
    // A tone limit is not a forbidden list.
    expect(
      names(
        postChecks(
          variant({ caption: 'cheapest' }),
          ctx({ rules: [{ kind: 'tone_limit', text: 'cheapest' }] }),
        ),
      ),
    ).toEqual([])
  })

  it('fails one_call_to_action on a blank call to action and format_complete on a blank headline', () => {
    expect(names(postChecks(variant({ callToAction: '  ' }), ctx()))).toEqual(['one_call_to_action'])
    expect(names(postChecks(variant({ visual: { headline: ' ', subline: null } }), ctx()))).toEqual([
      'format_complete',
    ])
  })

  it('fails one_call_to_action when the caption holds more than one link', () => {
    const two = variant({ caption: 'See https://aztek.example/a and www.aztek.example/b today.' })
    expect(names(postChecks(two, ctx()))).toEqual(['one_call_to_action'])
    expect(failedChecks(postChecks(two, ctx()))[0]!.reason).toMatch(/one thing/)
    const one = variant({ caption: 'See https://aztek.example/a for the range.' })
    expect(names(postChecks(one, ctx()))).toEqual([])
    // The same link twice is one link.
    const same = variant({ caption: 'https://aztek.example/a or https://aztek.example/a.' })
    expect(names(postChecks(same, ctx()))).toEqual([])
  })

  it('also reads the hashtags: a second link or a second thing to do hidden there fails one_call_to_action', () => {
    const link = variant({
      caption: 'See https://aztek.example/a for the range.',
      hashtags: ['www.aztek.example/b'],
    })
    expect(names(postChecks(link, ctx()))).toEqual(['one_call_to_action'])
    const phrase = variant({ caption: 'Open since 2019.', hashtags: ['ceramic', 'Call us'] })
    expect(names(postChecks(phrase, ctx()))).toEqual(['one_call_to_action'])
    expect(failedChecks(postChecks(phrase, ctx()))[0]!.reason).toMatch(/call us/)
    // The same link in the caption and a hashtag is one link; plain tags are fine.
    const same = variant({ caption: 'See https://aztek.example/a.', hashtags: ['https://aztek.example/a'] })
    expect(names(postChecks(same, ctx()))).toEqual([])
    expect(names(postChecks(variant({ hashtags: ['ceramic', 'pune'] }), ctx()))).toEqual([])
  })

  it.each([
    'DM us for a quote.',
    'Follow us for more.',
    'The link in bio has the details.',
    'CALL US on the weekend.',
    'Comment below with your car.',
    'Click the link to see more.',
    'Book now and save a slot.',
    'Book today.',
  ])('fails one_call_to_action when the caption asks for a second thing: %s', (line) => {
    const second = variant({ caption: `Open since 2019.\n\n${line}`, callToAction: 'Ask about a fitting' })
    expect(names(postChecks(second, ctx()))).toEqual(['one_call_to_action'])
  })

  it('accepts a caption that repeats its own call to action, and ignores other uses of the words', () => {
    const own = variant({ caption: 'Open since 2019. Book today.', callToAction: 'Book today' })
    expect(names(postChecks(own, ctx()))).toEqual([])
    const bookish = variant({ caption: 'A bookmark of our work, followed by care.' })
    expect(names(postChecks(bookish, ctx()))).toEqual([])
    const inPicture = variant({
      visual: { headline: 'Follow us', subline: null },
      callToAction: 'Book a fitting',
    })
    expect(names(postChecks(inPicture, ctx()))).toEqual(['one_call_to_action'])
  })

  it('fails format_complete on a caption over the channel limit, in plain words', () => {
    const long = variant({ caption: 'a'.repeat(120) })
    expect(names(postChecks(long, ctx({ captionLimit: 100 })))).toEqual(['format_complete'])
    expect(failedChecks(postChecks(long, ctx({ captionLimit: 100 })))[0]!.reason).toMatch(/100 characters/)
    expect(names(postChecks(long, ctx()))).toEqual([])
  })

  it('gives every failure a reason in plain words', () => {
    const checks = postChecks(
      variant({ callToAction: ' ', factIds: [OTHER] }),
      ctx({ rules: [{ kind: 'forbidden_word', text: 'coating' }] }),
    )
    for (const check of failedChecks(checks)) expect(check.reason).toMatch(/^[A-Z].*[.]$/)
    expect(checks.filter((c) => c.passed).every((c) => c.reason === null)).toBe(true)
  })
})
