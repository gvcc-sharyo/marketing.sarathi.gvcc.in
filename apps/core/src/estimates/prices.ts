import type { TrendResult } from '@mkt/shared'

// What making a script costs, as the customer is told it before anything is made. Whole rupees. The picture price is
// the owner's (2026-12-25: the picture maker is the platform's own code, so it costs little); the video prices are
// working prices until step 2 (video) settles them. One place to change them.
export const RUNWAY_CLIP_SECONDS = 10
export const RUNWAY_CLIP_INR = 150
export const CANVA_POST_INR = 10
// The slideshow of a script's own photos keeps its working price until it is made (step 2).
export const SLIDESHOW_INR = 30
// A picture post on a photo made with AI: the same price as the designed one (owner, 29 Dec 2026).
export const PHOTO_PRICE_INR = 10

// The call to action of a post the picture maker makes: a trend picture post has none of its own, and a post needs
// exactly one.
export const MADE_POST_CTA = 'Message us to know more'

export type MakeMethod = 'ai_video' | 'canva' | 'photo'

export interface MakeOption {
  method: MakeMethod | 'film'
  // Null for the one that costs nothing: the customer films it and we edit what they upload.
  priceInr: number | null
  title: string
  text: string
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`

// The ways a ready script can be made and what each costs. Ideas and ad words are not made into anything.
export function makeOptionsOf(result: TrendResult | null, aiPhotos = false): MakeOption[] {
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
        priceInr: SLIDESHOW_INR,
        title: 'From your own photos',
        text: `A moving slideshow of your photos with the words of this script, about ${rupees(SLIDESHOW_INR)}.`,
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
    // One made picture is on offer: an AI photo where it is switched on, the card drawn by code where it is not.
    const made: MakeOption = aiPhotos
      ? {
          method: 'photo',
          priceInr: PHOTO_PRICE_INR,
          title: 'A photo made with AI',
          text: `A realistic photo made for this post, with the headline on it and marked AI-generated, about ${rupees(PHOTO_PRICE_INR)}. Usually ready in a minute.`,
        }
      : {
          method: 'canva',
          priceInr: CANVA_POST_INR,
          title: 'A designed picture in your colours',
          text: `A picture post in your colours with this headline, about ${rupees(CANVA_POST_INR)}.`,
        }
    return [
      made,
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

// What each way is charged as on the ledger. A picture (and for now the slideshow) is made by the platform's own code;
// an AI photo is charged as the platform's too, since the customer buys a finished picture, not a tool.
export type MakeTool = 'runway' | 'canva' | 'higgsfield' | 'platform'
export const TOOL_OF: Record<MakeMethod, MakeTool> = {
  ai_video: 'runway',
  canva: 'platform',
  photo: 'platform',
}
