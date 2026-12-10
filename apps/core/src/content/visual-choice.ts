import {
  isPostBackground,
  isPostLayout,
  type PostBackground,
  type PostLayout,
  type VisualChange,
} from '@mkt/shared'

// The picture options in force for a post (R130): the owner's latest choice from the fixed lists, else what the
// post already had. Anything that is not on the lists is dropped here, so it can never reach a picture, whatever
// was stored or returned.
export interface PictureChoice {
  background: PostBackground | null
  layout: PostLayout | null
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export function pictureChoice(
  asked: VisualChange | { background?: unknown; layout?: unknown } | null | undefined,
  before: unknown,
): PictureChoice {
  const had = record(before)
  const ask = record(asked)
  const background = isPostBackground(ask.background)
    ? ask.background
    : isPostBackground(had.background)
      ? had.background
      : null
  const layout = isPostLayout(ask.layout) ? ask.layout : isPostLayout(had.layout) ? had.layout : null
  return { background, layout }
}

// What a version's provenance keeps of the choice: nothing for the defaults, so a post nobody changed is stored as
// it always was.
export const choiceFields = (choice: PictureChoice): Record<string, string> => ({
  ...(choice.background !== null && choice.background !== 'brand' ? { background: choice.background } : {}),
  ...(choice.layout !== null && choice.layout !== 'photo_band' ? { layout: choice.layout } : {}),
})

// What the owner's comment asked, from the lists only; null when it asked for nothing about the picture.
export function askedOf(change: VisualChange | null | undefined): VisualChange | null {
  const background = isPostBackground(change?.background) ? change.background : null
  const layout = isPostLayout(change?.layout) ? change.layout : null
  return background === null && layout === null ? null : { background, layout }
}
