import { describe, expect, it } from 'vitest'
import {
  assemblePostText,
  campaignOf,
  isLate,
  istParts,
  istTime,
  pausedOn,
  platformOfChannel,
  preparedCommandSchema,
  publishAt,
  tagLinks,
} from '../src/index.ts'

const TAGS = { source: 'instagram', campaign: 'aztek-organic-202612-launch', content: 'item-1' }
const own = (host: string) => host === 'aztek.in' || host === 'www.aztek.in'

describe('tagLinks', () => {
  it('tags an approved link, and tagging twice is the same as once', () => {
    const once = tagLinks('Read more at https://aztek.in/films now', TAGS, own)
    expect(once.links).toHaveLength(1)
    expect(once.links[0]!.approved).toBe(true)
    const url = new URL(once.links[0]!.tagged)
    expect(url.searchParams.get('utm_source')).toBe('instagram')
    expect(url.searchParams.get('utm_medium')).toBe('organic-social')
    expect(url.searchParams.get('utm_campaign')).toBe('aztek-organic-202612-launch')
    expect(url.searchParams.get('utm_content')).toBe('item-1')
    const twice = tagLinks(once.text, TAGS, own)
    expect(twice.text).toBe(once.text)
  })

  it('replaces a typed utm value and keeps other parameters', () => {
    const r = tagLinks('https://aztek.in/p?ref=a&utm_source=x&UTM_term=y', TAGS, own)
    const url = new URL(r.links[0]!.tagged)
    expect(url.searchParams.get('utm_source')).toBe('instagram')
    expect(url.searchParams.get('ref')).toBe('a')
    expect(url.searchParams.has('utm_term')).toBe(false)
  })

  it('leaves a shortener unchanged and reports it not approved', () => {
    const r = tagLinks('See https://bit.ly/abc123.', TAGS, own)
    expect(r.text).toBe('See https://bit.ly/abc123.')
    expect(r.links).toEqual([
      { original: 'https://bit.ly/abc123', tagged: 'https://bit.ly/abc123', approved: false },
    ])
  })

  it('finds www links and a link next to a hashtag, and keeps trailing punctuation', () => {
    const r = tagLinks('#sale www.aztek.in/a, and #new,https://aztek.in/b.', TAGS, own)
    expect(r.links.map((l) => l.approved)).toEqual([true, true])
    expect(r.text.startsWith('#sale https://www.aztek.in/a?utm_source=instagram')).toBe(true)
    expect(r.text.endsWith('.')).toBe(true)
  })

  it('writes the campaign words as a lower-case hyphen slug', () => {
    expect(campaignOf({ brandSlug: 'Aztek', weekStart: '2026-12-07', theme: 'Winter Film  Launch!' })).toBe(
      'aztek-organic-202612-winter-film-launch',
    )
    const r = tagLinks('https://aztek.in', { ...TAGS, campaign: 'Aztek Organic 2026' }, own)
    expect(new URL(r.links[0]!.tagged).searchParams.get('utm_campaign')).toBe('aztek-organic-2026')
  })
})

describe('assemblePostText', () => {
  it('holds the caption, the call to action and the hashtags and nothing else when no link or disclosure is given', () => {
    expect(assemblePostText({ caption: 'Caption.', callToAction: 'Call us.', hashtags: ['#a', '#b'] })).toBe(
      'Caption.\n\nCall us.\n\n#a #b',
    )
  })
  it('puts the link under the call to action and the disclosure last', () => {
    expect(
      assemblePostText({
        caption: 'C',
        callToAction: 'Visit',
        hashtags: ['#a'],
        link: 'https://aztek.in',
        disclosure: 'Ad',
      }),
    ).toBe('C\n\nVisit\nhttps://aztek.in\n\n#a\n\nAd')
  })
  it('omits empty parts', () => {
    expect(assemblePostText({ caption: 'C', callToAction: '', hashtags: [] })).toBe('C')
  })
})

describe('publishAt', () => {
  const at = (day: string, hhmm: string) => istTime(day, hhmm)
  const show = (d: Date) => `${istParts(d).day} ${istParts(d).time}`
  it('is the posting time when approved before it', () => {
    expect(
      show(publishAt({ day: '2026-12-15', postTime: '10:00', approvedAt: at('2026-12-15', '09:00') })),
    ).toBe('2026-12-15 10:00')
    expect(
      show(publishAt({ day: '2026-12-16', postTime: '10:00', approvedAt: at('2026-12-15', '22:00') })),
    ).toBe('2026-12-16 10:00')
  })
  it('is 15 minutes after approval when approved after the time on its own day', () => {
    expect(
      show(publishAt({ day: '2026-12-15', postTime: '10:00', approvedAt: at('2026-12-15', '10:20') })),
    ).toBe('2026-12-15 10:35')
  })
  it('is the next posting time when the 15 minutes would run into the next day', () => {
    expect(
      show(publishAt({ day: '2026-12-15', postTime: '10:00', approvedAt: at('2026-12-15', '23:50') })),
    ).toBe('2026-12-16 10:00')
  })
  it('is the next posting time at least 15 minutes after approval when the day is over', () => {
    expect(
      show(publishAt({ day: '2026-12-15', postTime: '10:00', approvedAt: at('2026-12-17', '08:00') })),
    ).toBe('2026-12-17 10:00')
    expect(
      show(publishAt({ day: '2026-12-15', postTime: '10:00', approvedAt: at('2026-12-17', '11:00') })),
    ).toBe('2026-12-18 10:00')
    expect(
      show(publishAt({ day: '2026-12-15', postTime: '10:00', approvedAt: at('2026-12-17', '09:50') })),
    ).toBe('2026-12-18 10:00')
  })
  it('is late only after the limit', () => {
    const t = at('2026-12-15', '10:00')
    expect(isLate(t, new Date(t.getTime() + 359 * 60_000), 360)).toBe(false)
    expect(isLate(t, new Date(t.getTime() + 361 * 60_000), 360)).toBe(true)
  })
})

describe('platformOfChannel', () => {
  it('reads a channel name and says plainly when there is none', () => {
    expect(platformOfChannel('Instagram ')).toBe('instagram')
    expect(platformOfChannel('youtube')).toBe('youtube')
    expect(platformOfChannel('tiktok')).toBeNull()
  })
})

describe('preparedCommandSchema', () => {
  const ok = {
    v: 1,
    platform: 'instagram',
    text: 'Hello',
    altText: 'A bottle',
    media: { sha256: 'a'.repeat(64), mime: 'image/png', byteLength: 100, width: 1080, height: 1350 },
    versionId: '11111111-1111-4111-8111-111111111111',
    versionHash: 'sha256:abc',
    itemId: '22222222-2222-4222-8222-222222222222',
    marker: '22222222-2222-4222-8222-222222222222',
    links: [],
    profileVersionId: null,
    scheduledAt: '2026-12-15T04:30:00.000Z',
    approvedDay: '2026-12-15',
  }
  it('takes a whole command, and refuses an extra key or a negative size', () => {
    expect(preparedCommandSchema.safeParse(ok).success).toBe(true)
    expect(preparedCommandSchema.safeParse({ ...ok, url: 'https://evil.test' }).success).toBe(false)
    expect(preparedCommandSchema.safeParse({ ...ok, media: { ...ok.media, byteLength: -1 } }).success).toBe(
      false,
    )
  })
})

describe('pausedOn', () => {
  it('reads a weekday rule for one day', () => {
    expect(pausedOn(['Publish nothing on Tuesdays'], '2026-12-15').paused).toBe(true)
    expect(pausedOn(['Publish nothing on Tuesdays'], '2026-12-16').paused).toBe(false)
  })
  it('names a rule it cannot read', () => {
    expect(pausedOn(['Be nice'], '2026-12-15')).toEqual({ paused: false, unreadable: ['Be nice'] })
  })
})
