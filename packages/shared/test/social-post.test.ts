import { describe, expect, it } from 'vitest'
import { prepareVersion } from '@mkt/canonical'
import {
  contentPayloadSchema,
  copywriterAgainstInput,
  copywriterFactIssues,
  copywriterInputSchema,
  copywriterQualityIssues,
  requestedLead,
  copywriterResultSchema,
  creativeDirectorAgainstInput,
  tidyDirectorReply,
  creativeDirectorReviewIssues,
  creativeDirectorInputSchema,
  creativeDirectorResultSchema,
  PASS_MARK,
  postEditSchema,
  BULK_KINDS,
  NEVER_BULK_KINDS,
  CONTENT_KINDS,
  socialPostPayload,
} from '../src/index.ts'

const F1 = '00000000-0000-4000-8000-0000000000f1'
const F2 = '00000000-0000-4000-8000-0000000000f2'
const F9 = '00000000-0000-4000-8000-0000000000f9'
const common = {
  today: '2026-12-04',
  brandName: 'Aztek',
  slot: { channel: 'Instagram', day: '2026-12-08', theme: 'Trust', topic: 'Our warranty' },
  facts: [
    { id: F1, statement: 'We coat cars in Pune.' },
    { id: F2, statement: 'Every coating carries a five year warranty.' },
  ],
  rules: [
    { kind: 'forbidden_word', text: 'Cheap' },
    { kind: 'competitor_not_named', text: 'Rival Coats' },
    { kind: 'tone_limit', text: 'Shouty' },
  ],
  voice: null,
  examples: [],
}
const input = copywriterInputSchema.parse({ ...common, profile: [], change: null })
const variant = (over: Record<string, unknown> = {}) => ({
  caption: 'Five years of warranty on every coating.',
  hashtags: ['#paint'],
  callToAction: 'Book a slot',
  factIds: [F2],
  visual: { headline: 'Five year warranty', subline: null },
  ...over,
})
const result = (variants: unknown[]) => copywriterResultSchema.parse({ variants, ask: null })

describe('copywriter result', () => {
  it('wants two or three variants, or a question', () => {
    expect(copywriterResultSchema.safeParse({ variants: [variant()], ask: null }).success).toBe(false)
    expect(copywriterResultSchema.safeParse({ variants: [variant(), variant()], ask: null }).success).toBe(
      true,
    )
    expect(
      copywriterResultSchema.safeParse({
        variants: [],
        ask: { text: 'Q?', why: 'Because.', options: [], suggested: null },
      }).success,
    ).toBe(true)
    expect(
      copywriterResultSchema.safeParse({ variants: [variant(), variant()], ask: null, extra: 1 }).success,
    ).toBe(false)
  })
})

describe('copywriterAgainstInput', () => {
  it('passes a clean result', () => {
    expect(copywriterAgainstInput(result([variant(), variant()]), input)).toEqual([])
  })
  it('rejects an unknown fact id', () => {
    const errors = copywriterAgainstInput(result([variant(), variant({ factIds: [F1, F9] })]), input)
    expect(errors.map((e) => e.path)).toEqual(['variants.1.factIds.1'])
  })
  it('rejects a forbidden word in any case, whole word only', () => {
    expect(
      copywriterAgainstInput(result([variant({ caption: 'Not CHEAP, just fair.' }), variant()]), input),
    ).toHaveLength(1)
    expect(
      copywriterAgainstInput(result([variant({ hashtags: ['#cheap'] }), variant()]), input),
    ).toHaveLength(1)
    expect(
      copywriterAgainstInput(result([variant({ callToAction: 'Beat Rival  Coats' }), variant()]), input),
    ).toHaveLength(1)
    expect(
      copywriterAgainstInput(
        result([variant({ visual: { headline: 'Cheap thrills', subline: null } }), variant()]),
        input,
      ),
    ).toHaveLength(1)
    // Part of a longer word is not the word; a tone limit is not a banned word.
    expect(
      copywriterAgainstInput(
        result([variant({ caption: 'Cheapskates and shouty fans.' }), variant()]),
        input,
      ),
    ).toEqual([])
  })
  it('rejects an over-long caption', () => {
    const long = { ...result([variant(), variant()]) }
    long.variants[0]!.caption = 'a'.repeat(2201)
    expect(copywriterAgainstInput(long, input).map((e) => e.path)).toContain('variants.0.caption')
  })
})

const dirInput = creativeDirectorInputSchema.parse({ ...common, variants: [variant(), variant(), variant()] })
const scores = (n = 4) => ({
  brandVoice: n,
  clarity: n,
  originality: n,
  fitForPlatform: n,
  callToAction: n,
  visualQuality: n,
})
const review = (index: number, over: Record<string, unknown> = {}) => ({
  index,
  scores: scores(),
  unsupportedWording: false,
  unsafe: false,
  extraCallToAction: false,
  note: 'Fine.',
  ...over,
})
const direct = (reviews: unknown[], winner: number | null) =>
  creativeDirectorResultSchema.parse({ reviews, winner, reason: 'Best fit.' })

describe('copywriterQualityIssues (R140)', () => {
  const warranty = variant({
    caption: 'Every coating carries a five year warranty. Fitted in Pune.',
    factIds: [F2, F1],
    visual: { headline: 'Five year warranty', subline: null },
  })
  const pune = variant({
    caption: 'We coat cars in Pune. Every coating has a warranty.',
    factIds: [F1, F2],
    visual: { headline: 'We coat cars', subline: null },
  })

  it('passes variants that lead with different facts and whose headlines the captions say', () => {
    expect(copywriterQualityIssues(result([warranty, pune]), input)).toEqual([])
  })

  it('refuses two variants that lead with the same fact, even in a different order', () => {
    const both = copywriterInputSchema.parse({
      ...common,
      slot: { ...common.slot, topic: 'We coat every car with a warranty' },
      profile: [],
      change: null,
    })
    const again = variant({
      ...warranty,
      caption: 'A five year warranty on every coating.',
      factIds: [F2, F1],
    })
    const issues = copywriterQualityIssues(result([warranty, again]), both)
    expect(issues.map((i) => i.path)).toEqual(['variants'])
    expect(issues[0]?.message).toContain('lead facts')
  })

  it('counts only the facts about the topic: a fact about another thing is no second angle', () => {
    // The topic is the warranty; F1 (coating cars in Pune) shares no word with it.
    const again = variant({ ...warranty, caption: 'A five year warranty on every coating.', factIds: [F2] })
    expect(copywriterQualityIssues(result([warranty, again]), input)).toEqual([])
  })

  it('asks for different leads only when writing from nothing: a change request keeps or names its own lead', () => {
    const picture = copywriterInputSchema.parse({
      ...common,
      slot: { ...common.slot, topic: 'We coat every car with a warranty' },
      profile: [],
      change: { comment: 'Change the layout.', previous: 'Five years of warranty on every coating.' },
    })
    const same = variant({ factIds: [F2, F1] })
    expect(copywriterQualityIssues(result([same, same]), picture)).toEqual([])
  })

  it('asks for as many different leads as the facts allow, no more', () => {
    const one = copywriterInputSchema.parse({
      ...common,
      facts: [common.facts[1]],
      profile: [],
      change: null,
    })
    expect(copywriterQualityIssues(result([warranty, warranty]), one)).toEqual([])
  })

  it('refuses a headline with a word the caption does not say, and takes the photo alt text as well', () => {
    const certified = variant({ ...warranty, visual: { headline: 'Certified coatings', subline: null } })
    expect(copywriterQualityIssues(result([certified, pune]), input).map((i) => i.path)).toEqual([
      'variants.0.visual.headline',
    ])
    const photo = '00000000-0000-4000-8000-0000000000a1'
    const withPhoto = copywriterInputSchema.parse({
      ...common,
      profile: [],
      change: null,
      photos: [{ id: photo, subject: 'Bottle', alt: 'A certified bottle on a shelf' }],
    })
    const onPhoto = variant({ ...certified, photoId: photo })
    expect(copywriterQualityIssues(result([onPhoto, pune]), withPhoto)).toEqual([])
  })

  it('reads plurals and endings alike', () => {
    const plural = variant({
      caption: 'The film is backed by test certifications.',
      visual: { headline: 'Test certification', subline: null },
    })
    expect(copywriterQualityIssues(result([plural, pune]), input)).toEqual([])
  })

  it('finds a lead the owner named, and holds each first sentence to it', () => {
    expect(requestedLead('Make it shorter and lead with the product test certifications.')).toBe(
      'certification',
    )
    expect(requestedLead('Start with the warranty and make it shorter')).toBe('warranty')
    expect(requestedLead('Make it shorter.')).toBeNull()
    const asked = copywriterInputSchema.parse({
      ...common,
      profile: [],
      change: { comment: 'Lead with the warranty.', previous: 'We coat cars in Pune.' },
    })
    expect(copywriterQualityIssues(result([warranty, pune]), asked).map((i) => i.path)).toEqual([
      'variants.1.caption',
    ])
  })
})

describe('the headline check reads other forms of a word and the photo subject (R142)', () => {
  const photo = '00000000-0000-4000-8000-0000000000a2'
  const withPhoto = copywriterInputSchema.parse({
    ...common,
    photos: [{ id: photo, subject: 'Water Marks Remover 1L', alt: 'A one litre bottle' }],
    profile: [],
    change: null,
  })
  const shown = variant({
    caption: 'Removes hard water marks from glass and chrome.',
    photoId: photo,
    visual: { headline: 'Water Marks Remover', subline: null },
  })

  it('takes "remover" for "removes", and words of the shown photo subject', () => {
    expect(copywriterQualityIssues(result([shown, shown]), withPhoto).map((i) => i.message)).not.toContain(
      expect.stringContaining('headline'),
    )
    const issues = copywriterQualityIssues(result([shown, shown]), withPhoto)
    expect(issues.filter((i) => i.path.includes('headline'))).toEqual([])
    const noPhoto = variant({
      ...shown,
      photoId: null,
      visual: { headline: 'Removes water marks', subline: null },
    })
    expect(copywriterQualityIssues(result([noPhoto, noPhoto]), withPhoto)).toEqual([])
  })

  it('still refuses a headline that covers other words than the caption says', () => {
    const part = variant({
      ...shown,
      photoId: null,
      caption: 'The film carries a five year warranty.',
      visual: { headline: 'Product test certifications', subline: null },
    })
    const issues = copywriterQualityIssues(result([part, part]), withPhoto)
    expect(issues.filter((i) => i.path.includes('headline')).length).toBe(2)
    // A different word with the same first letters is not the same word.
    const near = variant({ ...shown, photoId: null, visual: { headline: 'Warranty cover', subline: null } })
    expect(
      copywriterQualityIssues(result([near, near]), withPhoto).filter((i) => i.path.includes('headline')),
    ).not.toEqual([])
  })
})

describe('a claim keeps its condition (R141)', () => {
  const W = '00000000-0000-4000-8000-0000000000e1'
  const asked = copywriterInputSchema.parse({
    ...common,
    facts: [
      ...common.facts,
      { id: W, statement: 'The film carries a 5 to 10 year warranty, depending on the film type.' },
    ],
    profile: [],
    change: { comment: 'Make it shorter.', previous: 'x' },
  })
  const whole = variant({
    caption: 'The film carries a 5 to 10 year warranty, depending on the film type.',
    factIds: [W],
    visual: { headline: '5 to 10 year warranty', subline: null },
  })

  it('passes a caption that keeps the condition word for word, whatever the case or spacing', () => {
    expect(copywriterQualityIssues(result([whole, whole]), asked)).toEqual([])
    const spaced = variant({
      ...whole,
      caption: 'The film carries a 5 to 10 year warranty,  Depending   on the film type.',
    })
    expect(copywriterQualityIssues(result([spaced, spaced]), asked)).toEqual([])
  })

  it('refuses a warranty compressed or reworded, and names the check', () => {
    const short = variant({ ...whole, caption: 'Warranty: 5 to 10 years, by film type.' })
    const issues = copywriterQualityIssues(result([whole, short]), asked)
    expect(issues.map((i) => i.path)).toEqual(['variants.1.caption'])
    expect(issues[0]?.message).toContain('claim condition')
  })

  it('never checks what it cannot judge: no condition in the fact, the fact not cited, or the claim word not used', () => {
    // F2 (a five year warranty) has no condition clause.
    expect(copywriterQualityIssues(result([variant(), variant()]), asked)).toEqual([])
    // The caption does not say warranty, so there is no claim to keep whole.
    const other = variant({
      ...whole,
      caption: 'The film is fitted on cars.',
      visual: { headline: 'Fitted on cars', subline: null },
    })
    expect(copywriterQualityIssues(result([other, other]), asked)).toEqual([])
    // The fact is not one the variant cites.
    const uncited = variant({ ...whole, caption: 'Warranty: 5 to 10 years.', factIds: [F2] })
    expect(copywriterQualityIssues(result([uncited, uncited]), asked)).toEqual([])
  })
})

describe('the one-line parts of a variant', () => {
  it.each([
    ['headline', { visual: { headline: 'Five\nyears', subline: null } }],
    ['subline', { visual: { headline: 'Five years', subline: 'Warranty\r\non all' } }],
    ['callToAction', { callToAction: 'Book\na slot' }],
    ['hashtag', { hashtags: ['#pa\nint'] }],
  ])('refuses a line break in the %s, so it never reaches the version', (_part, over) => {
    expect(
      copywriterResultSchema.safeParse({ variants: [variant(over), variant()], ask: null }).success,
    ).toBe(false)
  })
  it('lets the caption run over several lines', () => {
    const caption = 'Five years.\n\nOn every coating.'
    expect(
      copywriterResultSchema.safeParse({ variants: [variant({ caption }), variant()], ask: null }).success,
    ).toBe(true)
  })
})

describe('what the worker refuses and what the core decides', () => {
  it("copywriterFactIssues names only an unknown fact: a forbidden word is the core's to drop", () => {
    const r = result([variant({ caption: 'Not CHEAP, just fair.' }), variant({ factIds: [F1, F9] })])
    expect(copywriterFactIssues(r, input).map((e) => e.path)).toEqual(['variants.1.factIds.1'])
    expect(copywriterAgainstInput(r, input).length).toBeGreaterThan(1)
  })
  it('creativeDirectorReviewIssues names only missing, duplicate or unknown reviews, not a bad winner', () => {
    const flagged = direct([review(0, { unsafe: true }), review(1), review(2)], 0)
    expect(creativeDirectorReviewIssues(flagged, dirInput)).toEqual([])
    expect(creativeDirectorAgainstInput(flagged, dirInput)).toHaveLength(1)
    expect(
      creativeDirectorReviewIssues(direct([review(0), review(0), review(1)], null), dirInput).length,
    ).toBeGreaterThan(0)
  })
})

describe('creativeDirectorAgainstInput', () => {
  it('rejects a winner that carries a second call to action', () => {
    const r = direct([review(0, { extraCallToAction: true }), review(1), review(2)], 0)
    expect(creativeDirectorAgainstInput(r, dirInput).map((e) => e.path)).toEqual(['winner'])
    expect(
      creativeDirectorAgainstInput(
        direct([review(0, { extraCallToAction: true }), review(1), review(2)], 1),
        dirInput,
      ),
    ).toEqual([])
  })
  it('wants the flag in every review', () => {
    const without = { ...review(0), extraCallToAction: undefined }
    expect(
      creativeDirectorResultSchema.safeParse({ reviews: [without, review(1)], winner: null, reason: 'None.' })
        .success,
    ).toBe(false)
  })
  it('passes a complete review with a good winner, or none', () => {
    expect(PASS_MARK).toBe(3)
    expect(creativeDirectorAgainstInput(direct([review(0), review(1), review(2)], 1), dirInput)).toEqual([])
    expect(creativeDirectorAgainstInput(direct([review(0), review(1), review(2)], null), dirInput)).toEqual(
      [],
    )
    expect(
      creativeDirectorAgainstInput(
        direct([review(0, { scores: scores(3) }), review(1), review(2)], 0),
        dirInput,
      ),
    ).toEqual([])
  })
  it('rejects a winner with a score of 2', () => {
    const r = direct([review(0), review(1, { scores: { ...scores(), clarity: 2 } }), review(2)], 1)
    expect(creativeDirectorAgainstInput(r, dirInput).map((e) => e.path)).toEqual(['winner.scores.clarity'])
  })
  it('rejects a winner flagged unsafe or unsupported', () => {
    expect(
      creativeDirectorAgainstInput(direct([review(0, { unsafe: true }), review(1), review(2)], 0), dirInput),
    ).toHaveLength(1)
    expect(
      creativeDirectorAgainstInput(
        direct([review(0, { unsupportedWording: true }), review(1), review(2)], 0),
        dirInput,
      ),
    ).toHaveLength(1)
  })
  it('wants one review per variant, and a winner that exists', () => {
    expect(creativeDirectorAgainstInput(direct([review(0), review(1)], null), dirInput)).toHaveLength(1)
    expect(
      creativeDirectorAgainstInput(direct([review(0), review(0), review(1)], null), dirInput).length,
    ).toBeGreaterThan(0)
    const two = creativeDirectorInputSchema.parse({ ...common, variants: [variant(), variant()] })
    expect(creativeDirectorAgainstInput(direct([review(0), review(1)], 2), two).map((e) => e.path)).toEqual([
      'winner',
    ])
  })
})

describe('socialPostPayload', () => {
  const ctx = {
    brandId: '00000000-0000-4000-8000-00000000000a',
    contentItemId: '00000000-0000-4000-8000-0000000000c1',
    channel: 'Instagram',
    brandName: 'Aztek',
    facts: [{ id: F2, statement: 'Warranty.', factHash: 'a'.repeat(64) }],
    visualAssetRef: null,
  }
  const v = result([variant(), variant()]).variants[0]!
  it('is a valid, deterministic payload', () => {
    const payload = socialPostPayload(v, ctx)
    expect(contentPayloadSchema.safeParse(payload).success).toBe(true)
    expect(payload.kind).toBe('social_post')
    expect(prepareVersion(payload).hash).toBe(prepareVersion(socialPostPayload(v, ctx)).hash)
  })
  it('carries the visual when there is one, and refuses an uncited fact', () => {
    const asset = {
      assetId: '00000000-0000-4000-8000-0000000000d1',
      sha256: 'b'.repeat(64),
      byteLength: 900,
      mediaType: 'image/svg+xml',
    }
    const payload = socialPostPayload(v, { ...ctx, visualAssetRef: asset })
    expect(contentPayloadSchema.safeParse(payload).success).toBe(true)
    expect(payload.assets?.[0]?.sha256).toBe('sha256:' + 'b'.repeat(64))
    expect(() => socialPostPayload({ ...v, factIds: [F9] }, ctx)).toThrow()
  })
  it('omits empty hashtags', () => {
    const payload = socialPostPayload({ ...v, hashtags: [] }, ctx)
    expect(contentPayloadSchema.safeParse(payload).success).toBe(true)
    expect(payload.hashtags).toBeUndefined()
  })
})

describe('tidyDirectorReply', () => {
  const full = { reviews: [review(0), review(1)], winner: 0, reason: 'Best fit.' }
  it('leaves a clean reply as it is', () => {
    expect(tidyDirectorReply(full, 2)).toEqual(full)
  })
  it('drops a stray closing brace or bracket at the end of a note or the reason', () => {
    const glitched = {
      ...full,
      reviews: [review(0, { note: 'Fine.}' }), review(1)],
      reason: 'Best fit.}]',
    }
    expect(tidyDirectorReply(glitched, 2)).toEqual(full)
  })
  it('drops a review for an index that was not given or that repeats one, when every variant is reviewed', () => {
    const padded = { ...full, reviews: [review(0), review(1), review(2, { note: 'Placeholder.' })] }
    expect(tidyDirectorReply(padded, 2)).toEqual(full)
    const repeated = { ...full, reviews: [review(0), review(1), review(1, { note: 'Placeholder.' })] }
    expect(tidyDirectorReply(repeated, 2)).toEqual(full)
  })
  it('does not repair a missing review: the reply stays unusable', () => {
    const missing = { ...full, reviews: [review(0)] }
    expect(tidyDirectorReply(missing, 2)).toEqual(missing)
    const wrongIndex = { ...full, reviews: [review(0), review(2)] }
    expect(tidyDirectorReply(wrongIndex, 2)).toEqual(wrongIndex)
  })
  it('passes anything that is not a reply object through', () => {
    expect(tidyDirectorReply('x', 2)).toBe('x')
    expect(tidyDirectorReply(null, 2)).toBeNull()
  })
})

describe('postEditSchema', () => {
  const ok = {
    versionId: '33333333-3333-4333-8333-333333333333',
    hash: 'sha256:abc',
    caption: 'A good caption',
    hashtags: ['#one'],
    callToAction: 'Call us',
  }
  it('takes the three fields and the version and hash that were shown', () => {
    expect(postEditSchema.safeParse(ok).success).toBe(true)
    expect(postEditSchema.safeParse({ ...ok, hashtags: [] }).success).toBe(true)
    // An edit that does not say which version it was made on is refused.
    expect(postEditSchema.safeParse({ ...ok, versionId: undefined }).success).toBe(false)
    expect(postEditSchema.safeParse({ ...ok, hash: undefined }).success).toBe(false)
  })
  it('refuses a caption of 2201 characters, a hashtag with a line break and an empty call to action', () => {
    expect(postEditSchema.safeParse({ ...ok, caption: 'x'.repeat(2200) }).success).toBe(true)
    expect(postEditSchema.safeParse({ ...ok, caption: 'x'.repeat(2201) }).success).toBe(false)
    expect(postEditSchema.safeParse({ ...ok, hashtags: ['#a\nb'] }).success).toBe(false)
    expect(postEditSchema.safeParse({ ...ok, callToAction: '' }).success).toBe(false)
    expect(postEditSchema.safeParse({ ...ok, callToAction: '   ' }).success).toBe(false)
  })
  it('refuses more than eight hashtags and any other key (facts and picture cannot be edited)', () => {
    expect(postEditSchema.safeParse({ ...ok, hashtags: Array(9).fill('#a') }).success).toBe(false)
    expect(postEditSchema.safeParse({ ...ok, factIds: [F1] }).success).toBe(false)
    expect(postEditSchema.safeParse({ ...ok, visual: { headline: 'x', subline: null } }).success).toBe(false)
  })
})

describe('bulk kinds', () => {
  it('are social posts and articles, and never a brief, campaign, ad or correction', () => {
    expect([...BULK_KINDS]).toEqual(['social_post', 'article'])
    for (const kind of NEVER_BULK_KINDS) expect((BULK_KINDS as readonly string[]).includes(kind)).toBe(false)
    expect([...NEVER_BULK_KINDS]).toEqual(
      expect.arrayContaining(['strategy_brief', 'campaign', 'ad', 'correction']),
    )
    for (const kind of BULK_KINDS) expect((CONTENT_KINDS as readonly string[]).includes(kind)).toBe(true)
  })
})

describe('photos in the writers input and output (photo posts)', () => {
  const photoId = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b'
  it('lets a variant name a photo of the library, or none, and an old variant without one still reads', async () => {
    const { copywriterResultSchema } = await import('../src/index.ts')
    const variant = (extra: object) => ({
      caption: 'c',
      hashtags: [],
      callToAction: 'Visit us',
      factIds: [photoId],
      visual: { headline: 'h', subline: null },
      ...extra,
    })
    for (const extra of [{}, { photoId }, { photoId: null }])
      expect(
        copywriterResultSchema.safeParse({ variants: [variant(extra), variant(extra)], ask: null }).success,
      ).toBe(true)
    expect(
      copywriterResultSchema.safeParse({ variants: [variant({ photoId: 'x' }), variant({})], ask: null })
        .success,
    ).toBe(false)
  })
  it('carries the photos as ids, subjects and descriptions only, never bytes, and at most 40', async () => {
    const { copywriterInputSchema } = await import('../src/index.ts')
    const base = { ...common, profile: [], change: null }
    expect(copywriterInputSchema.safeParse(base).success).toBe(true)
    const ok = { id: photoId, subject: 'Water Marks Remover 1L', alt: 'A bottle' }
    expect(copywriterInputSchema.safeParse({ ...base, photos: [ok] }).success).toBe(true)
    expect(copywriterInputSchema.safeParse({ ...base, photos: [{ ...ok, bytes: 'AAAA' }] }).success).toBe(
      false,
    )
    expect(
      copywriterInputSchema.safeParse({ ...base, photos: Array.from({ length: 41 }, () => ok) }).success,
    ).toBe(false)
  })
})
