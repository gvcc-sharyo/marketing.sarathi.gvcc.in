import { forbiddenPatterns, type PostVariant } from '@mkt/shared'

// The checks code runs on a post variant before the Creative Director sees it (Phase 3 design 5.4). Pure: a variant
// that fails any is dropped, whatever its scores would have been. A failed check carries a reason in plain words,
// which the copywriter reads when it is asked to write again and the owner reads when no variant is left.

export interface CheckOutcome {
  name: 'facts_current' | 'forbidden_list' | 'one_call_to_action' | 'format_complete'
  passed: boolean
  // Plain words; null when the check passed.
  reason: string | null
}

export interface PostCheckContext {
  // The ids of the brand's facts in force now.
  activeFactIds: ReadonlySet<string>
  // The brand's safety rules in force now.
  rules: readonly { kind: string; text: string }[]
}

const outcome = (name: CheckOutcome['name'], reason: string | null): CheckOutcome => ({
  name,
  passed: reason === null,
  reason,
})

export function postChecks(variant: PostVariant, ctx: PostCheckContext): CheckOutcome[] {
  const stale = variant.factIds.filter((id) => !ctx.activeFactIds.has(id.toLowerCase()))
  const places = [
    variant.caption,
    variant.callToAction,
    variant.visual.headline,
    ...(variant.visual.subline === null ? [] : [variant.visual.subline]),
    ...variant.hashtags,
  ]
  const hit = forbiddenPatterns(ctx.rules).find(({ pattern }) => places.some((text) => pattern.test(text)))
  return [
    outcome(
      'facts_current',
      stale.length === 0 ? null : "It relies on a fact that is no longer one of the brand's facts in force.",
    ),
    outcome(
      'forbidden_list',
      hit === undefined ? null : `It uses "${hit.rule.text}", which the brand's rules do not allow.`,
    ),
    outcome(
      'one_call_to_action',
      variant.callToAction.trim() === '' ? 'It has no call to action: say what the reader should do.' : null,
    ),
    outcome(
      'format_complete',
      variant.caption.trim() === '' || variant.visual.headline.trim() === ''
        ? 'It is missing its caption or the headline of its picture.'
        : null,
    ),
  ]
}

export const failedChecks = (checks: readonly CheckOutcome[]): CheckOutcome[] =>
  checks.filter((check) => !check.passed)
