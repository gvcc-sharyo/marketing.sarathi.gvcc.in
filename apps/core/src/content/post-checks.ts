import { forbiddenPatterns, itemTexts, type AeoItem, type PostVariant } from '@mkt/shared'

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
  // The most characters the channel allows in a caption (captionLimit in @mkt/shared).
  captionLimit: number
}

// A second call to action, found by code (the Creative Director also flags one it reads). A link is one; a phrase
// below is another when the call to action itself does not say it. The list is small on purpose: phrases that
// ask the reader to do something, whole phrases only, any case.
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/giu
export const ACTION_PHRASES = [
  'dm us',
  'follow us',
  'link in bio',
  'call us',
  'comment below',
  'click the link',
  'book now',
  'book today',
] as const
const phrasePattern = (phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, 'iu')

export function secondAction(variant: PostVariant): string | null {
  const links = new Set(
    [variant.caption, ...variant.hashtags]
      .flatMap((text) => [...text.matchAll(LINK)])
      .map((found) => found[0].replace(/[.,;:!?]+$/, '').toLowerCase()),
  )
  if (links.size > 1) return 'The caption holds more than one link: ask the reader for one thing only.'
  const own = variant.callToAction.toLowerCase()
  const places = [
    variant.caption,
    ...variant.hashtags,
    variant.visual.headline,
    ...(variant.visual.subline === null ? [] : [variant.visual.subline]),
  ]
  const found = ACTION_PHRASES.find(
    (phrase) => !own.includes(phrase) && places.some((text) => phrasePattern(phrase).test(text)),
  )
  return found === undefined
    ? null
    : `It also says "${found}": ask the reader for one thing only, the call to action.`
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
      variant.callToAction.trim() === ''
        ? 'It has no call to action: say what the reader should do.'
        : secondAction(variant),
    ),
    outcome(
      'format_complete',
      variant.caption.trim() === '' || variant.visual.headline.trim() === ''
        ? 'It is missing its caption or the headline of its picture.'
        : variant.caption.length > ctx.captionLimit
          ? `The caption is over ${ctx.captionLimit} characters: shorten it.`
          : null,
    ),
  ]
}

// The same four checks on an answer item (an item of the answers agent, kind answer_page): its facts are in force, none
// of its words is on the brand's never-say list, it asks the reader for nothing more than one thing (it needs no call to
// action, but a second link or a phrase like "book now" is refused), and it is whole and not too long.
export const ANSWER_MAX_CHARS = 3000
export function answerChecks(
  item: AeoItem,
  ctx: { activeFactIds: ReadonlySet<string>; rules: readonly { kind: string; text: string }[] },
): CheckOutcome[] {
  const stale = item.factIds.filter((id) => !ctx.activeFactIds.has(id.toLowerCase()))
  const texts = [...itemTexts(item).map(([, text]) => text), item.why]
  const hit = forbiddenPatterns(ctx.rules).find(({ pattern }) => texts.some((text) => pattern.test(text)))
  const asVariant: PostVariant = {
    caption: texts.join('\n'),
    hashtags: [],
    callToAction: '',
    factIds: [...item.factIds],
    visual: { headline: item.title, subline: null },
  }
  const total = texts.reduce((sum, text) => sum + text.length, 0)
  return [
    outcome(
      'facts_current',
      stale.length === 0 ? null : "It relies on a fact that is no longer one of the brand's facts in force.",
    ),
    outcome(
      'forbidden_list',
      hit === undefined ? null : `It uses "${hit.rule.text}", which the brand's rules do not allow.`,
    ),
    outcome('one_call_to_action', secondAction(asVariant)),
    outcome(
      'format_complete',
      item.title.trim() === '' || texts.some((text) => text.trim() === '')
        ? 'It is missing its title or a part of its text.'
        : total > ANSWER_MAX_CHARS
          ? `It is over ${ANSWER_MAX_CHARS} characters: shorten it.`
          : null,
    ),
  ]
}

export const failedChecks = (checks: readonly CheckOutcome[]): CheckOutcome[] =>
  checks.filter((check) => !check.passed)

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

// The variant a stored social post stands for, so the same code checks that ran on the writer's variants run on an
// edited or restored one. The headline and subline come from the provenance's `visual` (written from M14 on); a post
// made before that has them in its title (after "post: ") and in its picture's description ("headline. subline").
export function variantOfPayload(
  payload: Record<string, unknown>,
  provenance: Record<string, unknown> | null,
): PostVariant {
  const refs = Array.isArray(payload.fact_refs) ? payload.fact_refs : []
  const visual = record(provenance?.visual)
  const title = text(payload.title)
  const afterPost = title.indexOf(' post: ')
  const headline =
    text(visual.headline) || (afterPost >= 0 ? title.slice(afterPost + ' post: '.length) : title)
  let subline: string | null =
    typeof visual.subline === 'string' && visual.subline !== '' ? visual.subline : null
  if (provenance?.visual === undefined) {
    const assets = Array.isArray(payload.assets) ? payload.assets : []
    const alt = text(record(assets[0]).alt)
    if (alt.startsWith(`${headline}. `)) subline = alt.slice(headline.length + 2)
  }
  return {
    caption: text(payload.caption),
    hashtags: Array.isArray(payload.hashtags) ? payload.hashtags.filter((t) => typeof t === 'string') : [],
    callToAction: text(payload.call_to_action),
    factIds: refs.map((ref) => text(record(ref).fact_id)).filter((id) => id !== ''),
    visual: { headline, subline },
  }
}

// The variant the code checks read. A finished picture has no headline of its own (its words are in the picture and
// the platform cannot read them), so the owner's description of it stands in for the headline: the never-say list and
// the one-call-to-action check read it, and the headline-present check cannot fail on the words being absent.
export function checkedVariantOf(
  payload: Record<string, unknown>,
  provenance: Record<string, unknown> | null,
): PostVariant {
  const variant = variantOfPayload(payload, provenance)
  if (record(provenance?.visual).finished !== true) return variant
  const assets = Array.isArray(payload.assets) ? payload.assets : []
  const visual = assets.map(record).find((asset) => asset.role === 'visual')
  return { ...variant, visual: { headline: text(visual?.alt) || variant.visual.headline, subline: null } }
}

// The channel a stored post was made for: its title reads "<channel> post: <headline>".
export function channelOfPayload(payload: Record<string, unknown>): string {
  const title = text(payload.title)
  const at = title.indexOf(' post: ')
  return at > 0 ? title.slice(0, at) : ''
}
