import { z } from 'zod'

// A compliance profile's rules (content guidelines 15, plan O4): the disclosures a market requires on a post word for
// word, the phrases that may not appear, the most hashtags, and the label for an AI picture. Pure.

export const complianceRulesSchema = z.strictObject({
  disclosures: z
    .array(z.strictObject({ text: z.string().trim().min(1).max(300), when: z.literal('always') }))
    .max(10),
  prohibitedPhrases: z.array(z.string().trim().min(1).max(200)).max(100),
  maxHashtags: z.number().int().min(0).max(30).nullable(),
  aiImageLabel: z.string().trim().min(1).max(200).nullable(),
})
export type ComplianceRules = z.infer<typeof complianceRulesSchema>

export type ComplianceProblem = {
  code: 'required_disclosure' | 'prohibited_phrase' | 'too_many_hashtags'
  message: string
}

// The words appear as they are, not inside a longer word ("Ad" is not found in "Advert").
function containsWhole(text: string, words: string): boolean {
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(text)
}

// Checks the text that will be sent (assembled by code) against a profile. A disclosure must appear word for word.
export function checkCompliance(
  text: string,
  hashtags: readonly string[],
  rules: ComplianceRules,
): { ok: boolean; problems: ComplianceProblem[] } {
  const problems: ComplianceProblem[] = []
  for (const disclosure of rules.disclosures) {
    if (!containsWhole(text, disclosure.text)) {
      problems.push({
        code: 'required_disclosure',
        message: `The required line "${disclosure.text}" is not in the post word for word.`,
      })
    }
  }
  const lower = text.toLowerCase()
  for (const phrase of rules.prohibitedPhrases) {
    if (lower.includes(phrase.toLowerCase())) {
      problems.push({
        code: 'prohibited_phrase',
        message: `The post uses "${phrase}", which these rules do not allow.`,
      })
    }
  }
  if (rules.maxHashtags !== null && hashtags.length > rules.maxHashtags) {
    problems.push({
      code: 'too_many_hashtags',
      message: `The post has ${hashtags.length} hashtags; these rules allow ${rules.maxHashtags}.`,
    })
  }
  return { ok: problems.length === 0, problems }
}
