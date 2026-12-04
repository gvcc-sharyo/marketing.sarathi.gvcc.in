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
const ctx = (over: { active?: string[]; rules?: { kind: string; text: string }[] } = {}) => ({
  activeFactIds: new Set(over.active ?? [FACT]),
  rules: over.rules ?? [],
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

  it('gives every failure a reason in plain words', () => {
    const checks = postChecks(
      variant({ callToAction: ' ', factIds: [OTHER] }),
      ctx({ rules: [{ kind: 'forbidden_word', text: 'coating' }] }),
    )
    for (const check of failedChecks(checks)) expect(check.reason).toMatch(/^[A-Z].*[.]$/)
    expect(checks.filter((c) => c.passed).every((c) => c.reason === null)).toBe(true)
  })
})
