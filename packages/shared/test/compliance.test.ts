import { describe, expect, it } from 'vitest'
import { checkCompliance, complianceRulesSchema } from '../src/index.ts'

const rules = complianceRulesSchema.parse({
  disclosures: [{ text: 'Ad', when: 'always' }],
  prohibitedPhrases: ['miracle'],
  maxHashtags: 5,
  aiImageLabel: null,
})

describe('checkCompliance', () => {
  it('passes a post with the disclosure word for word', () => {
    expect(checkCompliance('Caption\n\n#a\n\nAd', ['#a'], rules).ok).toBe(true)
  })
  it('fails a disclosure worded differently', () => {
    const r = checkCompliance('Caption\n\nAdvert', ['#a'], rules)
    expect(r.ok).toBe(false)
    expect(r.problems[0]!.code).toBe('required_disclosure')
  })
  it('fails a sixth hashtag and a prohibited phrase, in plain words', () => {
    const r = checkCompliance('A Miracle cure. Ad', ['#1', '#2', '#3', '#4', '#5', '#6'], rules)
    expect(r.problems.map((p) => p.code).sort()).toEqual(['prohibited_phrase', 'too_many_hashtags'])
    expect(r.problems.every((p) => /[a-z]/.test(p.message) && !p.message.includes('_'))).toBe(true)
  })
  it('refuses rules with an extra key or an unknown condition', () => {
    expect(complianceRulesSchema.safeParse({ ...rules, extra: 1 }).success).toBe(false)
    expect(
      complianceRulesSchema.safeParse({ ...rules, disclosures: [{ text: 'Ad', when: 'sometimes' }] }).success,
    ).toBe(false)
  })
})
