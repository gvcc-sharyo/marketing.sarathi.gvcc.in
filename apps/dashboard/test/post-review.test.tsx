import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ItemReview } from '../src/screens/ItemReview'
import type { ContentItem, Version } from '../src/screens/item-actions'

const brandId = '6c77c301-7cb4-4c81-8551-1a0fbe6dce41'
const scores = (n: number) => ({
  brandVoice: n,
  clarity: n,
  originality: n,
  fitForPlatform: n,
  callToAction: n,
  visualQuality: n,
})
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><text>Paint, protected</text></svg>'

const postVersion = (over: Partial<Version> = {}): Version => ({
  id: 'b0000000-0000-4000-8000-000000000001',
  number: 1,
  state: 'awaiting_approval',
  stateChangedAt: '2026-12-07T10:00:00.000Z',
  hash: `sha256:${'1a2b3c4d5e6f'}${'0'.repeat(52)}`,
  hashScheme: 'cv1',
  payload: {
    kind: 'social_post',
    title: 'instagram post: Paint, protected',
    caption: 'Protect your paint for years.',
    hashtags: ['#coating'],
    call_to_action: 'Book a slot today',
    fact_refs: [{ fact_id: 'f1', text_hash: 'sha256:aa' }],
    assets: [{ role: 'visual', media_type: 'image/svg+xml', alt: 'Paint, protected' }],
  },
  provenance: {
    source: 'copywriter',
    alternatives: [
      {
        variant: { caption: 'A different caption.', hashtags: [], callToAction: 'Call us', factIds: ['f1'] },
        scores: scores(3),
        unsupportedWording: false,
        unsafe: false,
        note: 'Flatter.',
      },
    ],
    scores: scores(5),
    facts: [{ id: 'f1', statement: 'The film is 8 mil thick.' }],
    reason: 'It reads most like the brand.',
    visual_svg: SVG,
  },
  createdBy: { kind: 'agent', userId: null, runId: 'c0000000-0000-4000-8000-000000000001' },
  createdAt: '2026-12-07T10:00:00.000Z',
  checks: [
    { name: 'facts_current', kind: 'blocking', passed: true, detail: null, at: '2026-12-07T10:00:00.000Z' },
    { name: 'forbidden_list', kind: 'blocking', passed: true, detail: null, at: '2026-12-07T10:00:00.000Z' },
    {
      name: 'brand_voice',
      kind: 'score',
      passed: null,
      score: 4,
      detail: null,
      at: '2026-12-07T10:00:00.000Z',
    },
    { name: 'clarity', kind: 'score', passed: null, score: 2, detail: null, at: '2026-12-07T10:00:00.000Z' },
    {
      name: 'originality',
      kind: 'score',
      passed: null,
      score: 5,
      detail: null,
      at: '2026-12-07T10:00:00.000Z',
    },
    {
      name: 'fit_for_platform',
      kind: 'score',
      passed: null,
      score: 3,
      detail: null,
      at: '2026-12-07T10:00:00.000Z',
    },
    {
      name: 'call_to_action',
      kind: 'score',
      passed: null,
      score: 4,
      detail: null,
      at: '2026-12-07T10:00:00.000Z',
    },
    {
      name: 'visual_quality',
      kind: 'score',
      passed: null,
      score: 4,
      detail: null,
      at: '2026-12-07T10:00:00.000Z',
    },
  ],
  ...over,
})

const review = (version: Version, canDecide = true) => {
  const item: ContentItem = {
    id: 'a0000000-0000-4000-8000-000000000001',
    kind: 'social_post',
    currentVersionId: version.id,
    createdAt: '2026-12-07T10:00:00.000Z',
    versions: [version],
  }
  const noop = () => {}
  return renderToStaticMarkup(
    <ItemReview
      brandId={brandId}
      item={item}
      canDecide={canDecide}
      busy={false}
      notice={null}
      error={null}
      onApprove={noop}
      onReject={noop}
      onComment={noop}
      onAskChanges={noop}
      onEdit={noop}
    />,
  )
}

describe('reviewing a social post', () => {
  const html = review(postVersion())

  it('shows the preview as an image, never the svg itself', () => {
    expect(html).toContain('src="data:image/svg+xml;utf8,')
    expect(html).toContain('Protect your paint for years.')
    expect(html).not.toContain('<svg')
  })

  it('marks the chosen post and lists the alternatives with caption and scores in words', () => {
    expect(html).toContain('Chosen')
    expect(html).toContain('A different caption.')
    expect(html).toContain('Other versions the writers made')
    expect(html).toContain('Brand voice')
    expect(html).toContain('5 out of 5')
    expect(html).toContain('3 out of 5')
    expect(html).toContain('It reads most like the brand.')
  })

  it('shows the checks in plain words and the facts it relies on with their statements', () => {
    expect(html).toContain('The facts it uses are still current')
    expect(html).toContain('Nothing on the brand&#x27;s never-say list')
    expect(html).toContain('The film is 8 mil thick.')
    expect(html).not.toContain('facts_current')
  })

  it('shows each quality score as a number out of 5 with a plain label, never as not applicable', () => {
    const checks = html.slice(html.indexOf('Checks'))
    expect(checks).toContain('How closely it sounds like the brand')
    expect(checks).toContain('How clear it is')
    expect(checks).toContain('How good the picture is')
    expect(checks).toContain('4 out of 5')
    expect(checks).toContain('2 out of 5')
    expect(checks).not.toContain('Not applicable')
    expect(checks).not.toMatch(/brand_voice|fit_for_platform|visual_quality/)
  })

  it('says the picture is built from the post words and the brand colours, with no AI image', () => {
    expect(html).toMatch(
      /The picture is built from the post(&#x27;|')s own words and the brand(&#x27;|')s colours: no AI image\./,
    )
  })

  it('offers approve, comment, ask for changes and reject, and no edit', () => {
    expect(html).toContain('>Approve<')
    expect(html).toContain('>Ask for changes<')
    expect(html).toContain('>Reject<')
    expect(html).not.toContain('>Edit<')
  })

  it('shows no actions to someone who cannot decide', () => {
    expect(review(postVersion(), false)).not.toContain('>Approve<')
  })

  it('does not break when the version has no provenance or picture', () => {
    const bare = review(postVersion({ provenance: null }))
    expect(bare).toContain('Protect your paint for years.')
    expect(bare).not.toContain('<img')
  })
})
