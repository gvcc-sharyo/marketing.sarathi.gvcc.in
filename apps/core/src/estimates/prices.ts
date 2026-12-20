import type { TrendResult } from '@mkt/shared'

// What making a script costs, as the customer is told it before anything is made. Whole rupees. These are the working
// prices until the price list is settled with the owner (open decision: prices); one place to change them.
export const RUNWAY_CLIP_SECONDS = 10
export const RUNWAY_CLIP_INR = 150
export const CANVA_POST_INR = 30

export type MakeMethod = 'ai_video' | 'canva'

export interface MakeOption {
  method: MakeMethod | 'film'
  // Null for the one that costs nothing: the customer films it and we edit what they upload.
  priceInr: number | null
  title: string
  text: string
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`

// The ways a ready script can be made and what each costs. Ideas and ad words are not made into anything.
export function makeOptionsOf(result: TrendResult | null): MakeOption[] {
  if (!result) return []
  if (result.kind === 'video_script') {
    const seconds = Math.max(...result.scenes.map((s) => s.to))
    const clips = Math.max(1, Math.ceil(seconds / RUNWAY_CLIP_SECONDS))
    return [
      {
        method: 'ai_video',
        priceInr: clips * RUNWAY_CLIP_INR,
        title: 'AI video with Runway',
        text: `A fully edited video from this script: scenes, a voiceover, music and captions. ${clips} ${
          clips === 1 ? 'clip' : 'clips'
        } of ${RUNWAY_CLIP_SECONDS} seconds joined, about ${rupees(clips * RUNWAY_CLIP_INR)} from your AI credit.`,
      },
      {
        method: 'canva',
        priceInr: CANVA_POST_INR,
        title: 'From your own photos with Canva',
        text: `A moving slideshow of your photos with the words of this script, about ${rupees(CANVA_POST_INR)}.`,
      },
      {
        method: 'film',
        priceInr: null,
        title: 'Film it yourself',
        text: 'Free. This scene table is your shot list; upload what you film and we edit it.',
      },
    ]
  }
  if (result.kind === 'picture_post') {
    return [
      {
        method: 'canva',
        priceInr: CANVA_POST_INR,
        title: 'A designed picture with Canva',
        text: `A picture post in your colours with this headline, about ${rupees(CANVA_POST_INR)}.`,
      },
      {
        method: 'film',
        priceInr: null,
        title: 'Use your own photo',
        text: 'Free. Upload the photo and we place the headline on it.',
      },
    ]
  }
  return []
}

export const TOOL_OF: Record<MakeMethod, 'runway' | 'canva'> = { ai_video: 'runway', canva: 'canva' }
