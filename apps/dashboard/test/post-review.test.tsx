// @vitest-environment happy-dom
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ItemReview } from '../src/screens/ItemReview'
import { ItemScreen } from '../src/screens/ItemScreen'
import type { ContentItem, Version } from '../src/screens/item-actions'
import { Dom, sessionAs } from './dom-support'

const brandId = '6c77c301-7cb4-4c81-8551-1a0fbe6dce41'
const scores = (n: number) => ({
  brandVoice: n,
  clarity: n,
  originality: n,
  fitForPlatform: n,
  callToAction: n,
  visualQuality: n,
})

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
    picture: true,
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
      onEditPost={noop}
      onUndo={noop}
    />,
  )
}

describe('reviewing a social post', () => {
  const html = review(postVersion())

  it('shows the preview as an image, never the svg itself', () => {
    expect(html).toContain(
      'src="/api/v1/brands/6c77c301-7cb4-4c81-8551-1a0fbe6dce41/content/a0000000-0000-4000-8000-000000000001/versions/b0000000-0000-4000-8000-000000000001/picture"',
    )
    expect(html).not.toContain('data:image')
    expect(html).toContain('Protect your paint for years.')
    expect(html).not.toContain('<svg')
  })

  it('marks the chosen post and lists the alternatives with caption and scores in words', () => {
    expect(html).toContain('Chosen')
    expect(html).toContain('A different caption.')
    expect(html).toContain('Versions the writers made')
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

  it('offers approve, ask for changes, edit and reject, with comment as the quiet extra', () => {
    expect(html).toContain('>Approve<')
    expect(html).toContain('>Ask for changes<')
    expect(html).toContain('>Edit<')
    expect(html).toContain('>Reject<')
    expect(html).toContain('>Comment<')
    expect(html.indexOf('>Approve<')).toBeLessThan(html.indexOf('>Reject<'))
    expect(html).not.toContain('Undo approval')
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

const edited = (over: Partial<Version> = {}) =>
  postVersion({
    createdBy: { kind: 'user', userId: 'c0000000-0000-4000-8000-000000000009', runId: null },
    provenance: {
      source: 'copywriter',
      alternatives: [],
      facts: [],
      picture: true,
      edited: { fromVersionId: 'b0000000-0000-4000-8000-000000000001', at: '2026-12-07T11:00:00.000Z' },
    },
    ...over,
  })

describe('the labels on a post review', () => {
  const colouredProvenance = (extra: Record<string, unknown>) => {
    const base = postVersion().provenance as Record<string, unknown>
    return { ...base, ...extra }
  }

  it('says the caption was written by an AI writer and the picture was made by code, in the brand colours', () => {
    const html = review(
      postVersion({
        provenance: colouredProvenance({
          visual: { headline: 'Paint, protected', subline: 'Years', colours: 'brand', photo: false },
        }),
      }),
    )
    expect(html).toContain('Written by an AI writer')
    expect(html).toMatch(/Picture made by code in the brand(&#x27;|')s colours: no AI image/)
    expect(html).not.toContain('Edited by you')
  })

  it('says the standard colours when the post used them, and when it predates the colour setting', () => {
    const standard = review(
      postVersion({
        provenance: colouredProvenance({
          visual: { headline: 'H', subline: 'S', colours: 'default', photo: false },
        }),
      }),
    )
    expect(standard).toContain('Picture made by code in the standard colours: no AI image')
    expect(review(postVersion())).toContain('Picture made by code in the standard colours: no AI image')
  })

  it('reads the provenance the core really writes: a picture with no subline is stored as null', () => {
    const html = review(
      postVersion({
        provenance: colouredProvenance({
          visual: { headline: 'Paint, protected', subline: null, colours: 'default', photo: false },
        }),
      }),
    )
    // Had the null made the whole provenance unreadable, the picture, the other versions and the facts would vanish.
    expect(html).toContain('The film is 8 mil thick.')
    expect(html).toContain('A different caption.')
    expect(html).toContain('Paint, protected')
  })

  it('marks an edited version as edited by you, not written by an AI writer', () => {
    const html = review(edited())
    expect(html).toContain('Edited by you')
    expect(html).not.toContain('Written by an AI writer')
  })

  it('says a post the platform made was made for you, until a person edits it', () => {
    const made = { estimateId: 'e0000000-0000-4000-8000-000000000001', by: 'picture_maker' }
    const createdBy = { kind: 'user' as const, userId: 'c0000000-0000-4000-8000-000000000009', runId: null }
    const fresh = review(postVersion({ createdBy, provenance: colouredProvenance({ made }) }))
    expect(fresh).toContain('Written by an AI writer')
    expect(fresh).toContain('made for you')
    expect(fresh).not.toContain('Edited by you')
    expect(fresh).not.toContain('edited by a person')
    // One picture was made, so there is nothing it was chosen from.
    const alone = review(
      postVersion({ createdBy, provenance: colouredProvenance({ made, alternatives: [] }) }),
    )
    expect(alone).not.toContain('Chosen')

    const changed = review(
      postVersion({
        createdBy,
        provenance: colouredProvenance({
          made,
          edited: { fromVersionId: 'b0000000-0000-4000-8000-000000000001', at: '2026-12-07T11:00:00.000Z' },
        }),
      }),
    )
    expect(changed).toContain('Edited by you')
    expect(changed).not.toContain('made for you')
  })

  it('shows where each fact comes from, and still shows a fact that has no source recorded', () => {
    const html = review(
      postVersion({
        provenance: colouredProvenance({
          facts: [
            {
              id: 'f1',
              statement: 'The film is 8 mil thick.',
              sources: ['https://aztek.example/film', 'Brochure.pdf'],
            },
            { id: 'f2', statement: 'It is made in Pune.' },
          ],
        }),
      }),
    )
    expect(html).toContain('The film is 8 mil thick.')
    expect(html).toContain('Source: https://aztek.example/film, Brochure.pdf')
    expect(html).toContain('It is made in Pune.')
    expect(html.match(/Source:/g)).toHaveLength(1)
  })

  it('shows a post made before the edit and colour features, which has neither picture detail nor sources', () => {
    const html = review(postVersion({ provenance: { source: 'copywriter', alternatives: [], facts: [] } }))
    expect(html).toContain('Protect your paint for years.')
    expect(html).toContain('>Approve<')
  })
})

describe('the photo of a post', () => {
  const withVisual = (visual: Record<string, unknown>) =>
    postVersion({
      provenance: { ...(postVersion().provenance as Record<string, unknown>), visual },
    })

  it('says the picture is the brand own photo, naming the product', () => {
    const html = review(
      withVisual({
        headline: 'H',
        subline: null,
        colours: 'default',
        photo: true,
        photoId: 'p1',
        photoSubject: 'Degreaser 1L',
      }),
    )
    expect(html).toContain('Your own photo: Degreaser 1L. The words are added by code: no AI image')
    expect(html).not.toContain('Picture made by code in')
  })

  it('shows the plain warning on a post with a text picture', () => {
    const html = review(
      withVisual({
        headline: 'H',
        subline: null,
        colours: 'default',
        photo: false,
        photoWarning: 'No photo yet. Add one.',
      }),
    )
    expect(html).toContain('No photo yet. Add one.')
    expect(html).toContain('data-picture="no-photo"')
  })
})

describe('replacing the photo of a post, on the screen', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())
  const PHOTO = (n: number, over: Record<string, unknown> = {}) => ({
    id: `d0000000-0000-4000-8000-00000000000${n}`,
    status: 'active',
    title: 't',
    alt: `Alt ${n}`,
    subject: `Product ${n}`,
    mime: 'image/jpeg',
    width: 800,
    height: 600,
    sizeBytes: 1,
    source: 'uploaded',
    sourceHost: null,
    sourceUrl: null,
    ...over,
  })
  const library = (photos: unknown[]) => ({
    photos,
    import: null,
    limits: { live: photos.length, candidates: 0 },
  })
  const current = () =>
    postVersion({
      provenance: {
        ...(postVersion().provenance as Record<string, unknown>),
        visual: {
          headline: 'H',
          subline: null,
          colours: 'default',
          photo: true,
          photoId: PHOTO(1).id,
          photoSubject: 'Product 1',
        },
      },
    })
  const open = async (version: Version, role: 'approver' | 'owner' = 'approver') => {
    dom.replies.push({ status: 200, body: itemOf(version) })
    await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, sessionAs(role))
  }

  it('shows the library as pictures, marks the one in use, and sends only the version, hash and photo', async () => {
    await open(current())
    dom.replies.push({ status: 200, body: library([PHOTO(1), PHOTO(2)]) })
    await dom.click('Replace the photo')
    expect(dom.host.querySelectorAll('.photo-pick img')).toHaveLength(2)
    expect(dom.text()).toContain('In use now')
    expect((dom.host.querySelector(`[data-photo="${PHOTO(1).id}"]`) as HTMLButtonElement).disabled).toBe(true)
    expect(dom.button('Use this photo').disabled).toBe(true)
    ;(dom.host.querySelector(`[data-photo="${PHOTO(2).id}"]`) as HTMLButtonElement).click()
    await dom.settle()
    dom.replies.push(
      { status: 201, body: { versionId: V2, number: 2, state: 'awaiting_approval', failed: [] } },
      {
        status: 200,
        body: itemOf(
          { ...current(), state: 'superseded' },
          postVersion({ id: V2, number: 2, state: 'awaiting_approval' }),
        ),
      },
    )
    await dom.click('Use this photo')
    expect(dom.writes()).toEqual([
      {
        url: expect.stringContaining(`/content/${ITEM}/post-photo`),
        method: 'POST',
        body: { versionId: V1, hash: postVersion().hash, photoId: PHOTO(2).id },
      },
    ])
    expect(dom.text()).toContain('The photo is replaced. Saved as version 2. All checks passed.')
  })

  it('says so when the library has no photo, and when the photo is gone', async () => {
    await open(current())
    dom.replies.push({ status: 200, body: library([]) })
    await dom.click('Replace the photo')
    expect(dom.text()).toContain('Your library has no photos yet.')
    await dom.click('Cancel')

    dom.replies.push({ status: 200, body: library([PHOTO(1), PHOTO(2)]) })
    await dom.click('Replace the photo')
    ;(dom.host.querySelector(`[data-photo="${PHOTO(2).id}"]`) as HTMLButtonElement).click()
    await dom.settle()
    dom.replies.push({
      status: 409,
      body: {
        error: {
          code: 'photo_not_available',
          message: 'That photo is not in your library any more. Choose another.',
        },
      },
    })
    await dom.click('Use this photo')
    expect(dom.text()).toContain('That photo is not in your library any more.')
  })

  it('is not offered to a viewer', async () => {
    dom.replies.push({ status: 200, body: itemOf(current()) })
    await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, sessionAs('viewer'))
    expect(dom.buttons('Replace the photo')).toHaveLength(0)
  })
})

describe('the versions the writers made, as tabs', () => {
  const twoAlternatives = () => {
    const base = postVersion().provenance as { alternatives: Array<Record<string, unknown>> }
    const alt = (caption: string) => ({
      variant: { caption, hashtags: [], callToAction: 'Call us', factIds: [] },
      scores: scores(3),
      note: `Note for ${caption}`,
      picture: true,
    })
    return { ...base, alternatives: [alt('Second caption.'), alt('Third caption.')] }
  }

  it('lists Chosen, Version 2 and Version 3 as tabs, each with its own phone frame', () => {
    const html = review(postVersion({ provenance: twoAlternatives() }))
    expect(html).toContain('role="tablist"')
    expect([...html.matchAll(/role="tab"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([
      'Chosen',
      'Version 2',
      'Version 3',
    ])
    expect(html.match(/role="tabpanel"/g)).toHaveLength(3)
    expect(html).toContain('Second caption.')
    expect(html).toContain('Note for Third caption.')
  })

  it('shows no tabs when the writers made only one version', () => {
    const base = postVersion().provenance as Record<string, unknown>
    const html = review(postVersion({ provenance: { ...base, alternatives: [] } }))
    expect(html).not.toContain('role="tablist"')
  })
})

describe('what the actions offer on a post', () => {
  it('puts the reasons at the top of a post that failed its checks, and makes Edit the next action', () => {
    const html = review(
      postVersion({
        state: 'check_failed',
        checks: [
          {
            name: 'one_call_to_action',
            kind: 'blocking',
            passed: false,
            detail: { reason: 'It asks for two different things: book a slot and DM us.' },
            at: '2026-12-07T10:00:00.000Z',
          },
        ],
      }),
    )
    expect(html).toContain('did not pass its checks')
    expect(html).toContain('It asks for two different things: book a slot and DM us.')
    expect(html).toMatch(/<button class="btn primary"[^>]*>Edit<\/button>/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Approve<\/button>/)
  })

  it('offers Undo approval, and the sentence that goes with it, only on an approved post', () => {
    const html = review(postVersion({ state: 'approved' }))
    expect(html).toContain('Undo approval')
    expect(html).toContain(
      'Approved. Post it by hand, then press &quot;I posted it&quot;. You can take the approval back until then.',
    )
    expect(review(postVersion())).not.toContain('Undo approval')
  })

  it('shows no action, not even Undo approval, to someone who cannot decide', () => {
    const html = review(postVersion({ state: 'approved' }), false)
    expect(html).not.toContain('Undo approval')
    expect(html).not.toContain('>Edit<')
    expect(html).not.toContain('>Approve<')
  })

  it('keeps the action bar a bottom bar of its own for a post', () => {
    expect(review(postVersion())).toContain('actionbar post-actions')
  })
})

const ITEM = 'a0000000-0000-4000-8000-000000000001'
const V1 = 'b0000000-0000-4000-8000-000000000001'
const V2 = 'b0000000-0000-4000-8000-000000000002'
const itemOf = (...versions: Version[]): ContentItem => ({
  id: ITEM,
  kind: 'social_post',
  currentVersionId: versions.at(-1)!.id,
  createdAt: '2026-12-07T10:00:00.000Z',
  versions,
})

describe('editing, undoing and reading a post on the screen', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())
  const open = async (item: ContentItem, role: 'approver' | 'owner' = 'approver') => {
    dom.replies.push({ status: 200, body: item })
    await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, sessionAs(role))
  }
  const second = () => ({ ...postVersion({ id: V2, number: 2, state: 'awaiting_approval' }) })

  it('opens the edit form with the picture read-only and says the changes are checked again', async () => {
    await open(itemOf(postVersion()))
    await dom.click('Edit')
    expect(dom.field('post-caption')?.value).toBe('Protect your paint for years.')
    expect((dom.field('post-hashtags') as HTMLTextAreaElement).value).toBe('#coating')
    expect(dom.field('post-cta')?.value).toBe('Book a slot today')
    expect(dom.text()).toContain('Your changes are checked again before you can approve.')
    expect(dom.host.querySelectorAll('form img').length).toBe(1)
  })

  it('saves only the three fields, and says all checks passed on the new version', async () => {
    await open(itemOf(postVersion()))
    await dom.click('Edit')
    dom.type('post-caption', 'A new caption.')
    dom.type('post-hashtags', '#one\n#two\n')
    dom.type('post-cta', 'Call us today')
    dom.replies.push(
      { status: 201, body: { versionId: V2, number: 2, state: 'awaiting_approval', failed: [] } },
      { status: 200, body: itemOf({ ...postVersion({ state: 'superseded' }) }, second()) },
    )
    await dom.submit('Save and check again')
    expect(dom.writes()).toHaveLength(1)
    expect(dom.writes()[0]?.url).toContain(`/content/${ITEM}/post-edit`)
    expect(dom.writes()[0]?.body).toEqual({
      versionId: V1,
      hash: postVersion().hash,
      caption: 'A new caption.',
      hashtags: ['#one', '#two'],
      callToAction: 'Call us today',
    })
    expect(dom.text()).toContain('Saved as version 2. All checks passed.')
  })

  it('when the post changed while editing, says so, shows the latest version and keeps what was typed', async () => {
    await open(itemOf(postVersion()))
    await dom.click('Edit')
    dom.type('post-caption', 'My own better caption.')
    dom.replies.push(
      {
        status: 409,
        body: { error: { code: 'stale_hash', message: 'The post changed while you were editing.' } },
      },
      { status: 200, body: itemOf({ ...postVersion({ state: 'superseded' }) }, second()) },
    )
    await dom.submit('Save and check again')
    expect(dom.writes()).toHaveLength(1)
    // The item was read again.
    expect(dom.calls.at(-1)).toMatchObject({ method: 'GET' })
    expect(dom.text()).toContain('This post changed while you were editing')
    // What the person typed is still in the form, so it is not lost.
    expect(dom.field('post-caption')?.value).toBe('My own better caption.')
    // Saving again is of the version that is now shown.
    dom.replies.push(
      {
        status: 201,
        body: {
          versionId: 'b0000000-0000-4000-8000-000000000009',
          number: 3,
          state: 'awaiting_approval',
          failed: [],
        },
      },
      { status: 200, body: itemOf({ ...postVersion({ state: 'superseded' }) }, second()) },
    )
    await dom.submit('Save and check again')
    expect(dom.writes()[1]?.body).toMatchObject({ versionId: V2, hash: second().hash })
  })

  it('reads the post again when it can no longer be edited, as undo does', async () => {
    await open(itemOf(postVersion()))
    await dom.click('Edit')
    dom.replies.push(
      {
        status: 409,
        body: { error: { code: 'not_editable', message: 'This post can no longer be edited here.' } },
      },
      { status: 200, body: itemOf(postVersion({ state: 'approved' })) },
    )
    await dom.submit('Save and check again')
    expect(dom.text()).toContain('This post can no longer be edited here.')
    expect(dom.calls.at(-1)).toMatchObject({ method: 'GET' })
    // The screen now shows what the core holds: an approved post, with Undo approval.
    expect(dom.buttons('Undo approval')).toHaveLength(1)
  })

  it('says the new version needs a decision, with the reasons, when the checks fail', async () => {
    await open(itemOf(postVersion()))
    await dom.click('Edit')
    dom.type('post-cta', 'DM us')
    dom.replies.push(
      {
        status: 201,
        body: {
          versionId: V2,
          number: 2,
          state: 'check_failed',
          failed: ['It asks for two different things.'],
        },
      },
      {
        status: 200,
        body: itemOf({ ...postVersion({ state: 'superseded' }) }, { ...second(), state: 'check_failed' }),
      },
    )
    await dom.submit('Save and check again')
    expect(dom.text()).toContain(
      'Saved as version 2, but it needs your decision: It asks for two different things.',
    )
  })

  it('does not send an empty caption', async () => {
    await open(itemOf(postVersion()))
    await dom.click('Edit')
    dom.type('post-caption', '   ')
    await dom.submit('Save and check again')
    expect(dom.writes()).toHaveLength(0)
    expect(dom.text()).toContain('Write the caption first.')
  })

  it('switches the picture and words when another version tab is chosen', async () => {
    const base = postVersion().provenance as Record<string, unknown>
    const alt = {
      variant: { caption: 'Second caption.', hashtags: [], callToAction: 'Call us', factIds: [] },
      scores: scores(3),
      picture: true,
    }
    await open(itemOf(postVersion({ provenance: { ...base, alternatives: [alt] } })))
    const panels = () => [...dom.host.querySelectorAll('[role="tabpanel"]')] as HTMLElement[]
    expect(panels().map((p) => p.hidden)).toEqual([false, true])
    await dom.click('Version 2')
    expect(panels().map((p) => p.hidden)).toEqual([true, false])
    expect(panels()[1]?.textContent).toContain('Second caption.')
    expect(dom.host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Version 2')
  })

  it('draws each other version by its own address and labels it by its own photo, not the chosen one', async () => {
    const base = postVersion().provenance as Record<string, unknown>
    const withPhoto = {
      variant: { caption: 'Second caption.', hashtags: [], callToAction: 'Call us', factIds: [] },
      scores: scores(3),
      picture: true,
      photoId: 'd0000000-0000-4000-8000-000000000002',
      photoSubject: 'Degreaser 1L',
    }
    const noPhoto = {
      variant: { caption: 'Third caption.', hashtags: [], callToAction: 'Call us', factIds: [] },
      scores: scores(3),
      picture: true,
      photoId: null,
    }
    const chosen = {
      ...base,
      visual: {
        headline: 'H',
        photo: true,
        photoId: 'd0000000-0000-4000-8000-000000000001',
        photoSubject: 'Water Marks Remover 1L',
      },
      alternatives: [withPhoto, noPhoto],
    }
    await open(itemOf(postVersion({ provenance: chosen })))
    const panels = [...dom.host.querySelectorAll('[role="tabpanel"]')] as HTMLElement[]
    const srcs = panels.map((p) => p.querySelector('img.post-pic, img')?.getAttribute('src') ?? '')
    expect(srcs[1]).toMatch(/\/alternatives\/0\/picture$/)
    expect(srcs[2]).toMatch(/\/alternatives\/1\/picture$/)
    expect(panels[0]?.textContent).toContain('Water Marks Remover 1L')
    expect(panels[1]?.textContent).toContain('Degreaser 1L')
    expect(panels[1]?.textContent).not.toContain('Water Marks Remover 1L')
    expect(panels[2]?.textContent).not.toContain('Water Marks Remover 1L')
    expect(panels[2]?.textContent).toContain('No photo yet')
  })

  it('takes an approval back, then shows the post waiting again as a new version', async () => {
    await open(itemOf(postVersion({ state: 'approved' })))
    dom.replies.push(
      { status: 201, body: { versionId: V2, number: 2, state: 'awaiting_approval', failed: [] } },
      { status: 200, body: itemOf({ ...postVersion({ state: 'invalidated' }) }, second()) },
    )
    await dom.click('Undo approval')
    expect(dom.writes()[0]?.url).toContain(`/content/${ITEM}/versions/${V1}/undo`)
    expect(dom.text()).toContain('Approval taken back. The post is waiting for you again as version 2.')
    expect(dom.buttons('Undo approval')).toHaveLength(0)
  })

  it("shows the core's plain sentence when the post can no longer be taken back", async () => {
    await open(itemOf(postVersion({ state: 'approved' })))
    dom.replies.push({
      status: 409,
      body: {
        error: {
          code: 'cannot_undo',
          message: 'This post has already been sent or scheduled and can no longer be taken back.',
        },
      },
    })
    await dom.click('Undo approval')
    expect(dom.text()).toContain(
      'This post has already been sent or scheduled and can no longer be taken back.',
    )
  })

  it('shows a viewer the post and none of the actions', async () => {
    dom.replies.push({ status: 200, body: itemOf(postVersion()) })
    await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, {
      ...sessionAs('approver'),
      memberships: [{ brandId, role: 'viewer' }],
    })
    expect(dom.text()).toContain('Protect your paint for years.')
    expect(dom.buttons('Approve')).toHaveLength(0)
    expect(dom.buttons('Edit')).toHaveLength(0)
  })
})

describe('using a finished picture for a post, on the screen', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())
  const FIN = (n: number, over: Record<string, unknown> = {}) => ({
    id: `e0000000-0000-4000-8000-00000000000${n}`,
    kind: 'finished',
    status: 'active',
    title: 'post.png',
    alt: `Diwali offer ${n}`,
    subject: '',
    mime: 'image/png',
    width: 1080,
    height: 1350,
    sizeBytes: 1,
    source: 'uploaded',
    sourceHost: null,
    sourceUrl: null,
    ...over,
  })
  const PHOTO = {
    id: 'd0000000-0000-4000-8000-000000000001',
    kind: 'photo',
    status: 'active',
    title: 't',
    alt: 'A bottle',
    subject: 'Product 1',
    mime: 'image/jpeg',
    width: 800,
    height: 600,
    sizeBytes: 1,
    source: 'uploaded',
    sourceHost: null,
    sourceUrl: null,
  }
  const library = (photos: unknown[]) => ({
    photos,
    import: null,
    limits: { live: 0, candidates: 0 },
  })
  const waiting = () => postVersion()
  const open = async (version: Version, role: 'approver' | 'owner' | 'viewer' = 'approver') => {
    dom.replies.push({ status: 200, body: itemOf(version) })
    await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, sessionAs(role))
  }

  it('lists only finished pictures, marks the one in use, and sends only the version, hash and picture', async () => {
    await open(waiting())
    dom.replies.push({ status: 200, body: library([PHOTO, FIN(1), FIN(2)]) })
    await dom.click('Use a finished picture')
    expect(dom.host.querySelectorAll('.photo-pick img')).toHaveLength(2)
    expect(dom.text()).not.toContain('Product 1')
    expect(dom.button('Use this picture').disabled).toBe(true)
    ;(dom.host.querySelector(`[data-photo="${FIN(2).id}"]`) as HTMLButtonElement).click()
    await dom.settle()
    dom.replies.push(
      { status: 201, body: { versionId: V2, number: 2, state: 'awaiting_approval', failed: [] } },
      {
        status: 200,
        body: itemOf({ ...waiting(), state: 'superseded' }, postVersion({ id: V2, number: 2 })),
      },
    )
    await dom.click('Use this picture')
    expect(dom.writes()).toEqual([
      {
        url: expect.stringContaining(`/content/${ITEM}/post-finished-picture`),
        method: 'POST',
        body: { versionId: V1, hash: postVersion().hash, photoId: FIN(2).id },
      },
    ])
    expect(dom.text()).toContain('The finished picture is in place. Saved as version 2. All checks passed.')
    expect(dom.text()).toContain('Check the words in the picture yourself.')
  })

  it('marks the finished picture the post uses now and does not offer it again', async () => {
    const inUse = postVersion({
      provenance: {
        ...(postVersion().provenance as Record<string, unknown>),
        visual: { headline: 'H', subline: null, photo: false, finished: true, finishedId: FIN(1).id },
      },
    })
    await open(inUse)
    dom.replies.push({ status: 200, body: library([FIN(1), FIN(2)]) })
    await dom.click('Use a finished picture')
    expect(dom.text()).toContain('In use now')
    expect((dom.host.querySelector(`[data-photo="${FIN(1).id}"]`) as HTMLButtonElement).disabled).toBe(true)
  })

  it('adds a picture from the device and uses it, with its description in a header', async () => {
    await open(waiting())
    dom.replies.push({ status: 200, body: library([]) })
    await dom.click('Use a finished picture')
    expect(dom.text()).toContain('Your library has no finished pictures yet.')
    const field = dom.field('finished-pick-file') as HTMLInputElement
    const file = new File([new Uint8Array(2_000_000)], 'diwali.png', { type: 'image/png' })
    Object.defineProperty(field, 'files', { value: [file], configurable: true })
    act(() => {
      field.dispatchEvent(new Event('change', { bubbles: true }))
    })
    dom.type('finished-pick-alt', 'Diwali offer: 20 percent off')
    dom.replies.push(
      { status: 201, body: { photo: FIN(3) } },
      { status: 201, body: { versionId: V2, number: 2, state: 'awaiting_approval', failed: [] } },
      {
        status: 200,
        body: itemOf({ ...waiting(), state: 'superseded' }, postVersion({ id: V2, number: 2 })),
      },
    )
    await dom.submit('Add and use this picture')
    const [upload, use] = dom.writes()
    expect(upload?.body).toEqual({ bytes: 2_000_000 })
    expect(upload?.headers).toMatchObject({
      'x-photo-kind': 'finished',
      'x-photo-alt': encodeURIComponent('Diwali offer: 20 percent off'),
    })
    expect(upload?.headers).not.toHaveProperty('x-photo-subject')
    expect(use?.body).toEqual({ versionId: V1, hash: postVersion().hash, photoId: FIN(3).id })
  })

  it('refuses a picture over 3 MB, and one without a description, before anything is sent', async () => {
    await open(waiting())
    dom.replies.push({ status: 200, body: library([]) })
    await dom.click('Use a finished picture')
    const field = dom.field('finished-pick-file') as HTMLInputElement
    const big = new File([new Uint8Array(3_200_000)], 'big.png', { type: 'image/png' })
    Object.defineProperty(field, 'files', { value: [big], configurable: true })
    act(() => {
      field.dispatchEvent(new Event('change', { bubbles: true }))
    })
    dom.type('finished-pick-alt', 'Words')
    await dom.submit('Add and use this picture')
    expect(dom.text()).toContain('larger than 3 MB')
    const ok = new File([new Uint8Array(1000)], 'ok.png', { type: 'image/png' })
    Object.defineProperty(field, 'files', { value: [ok], configurable: true })
    act(() => {
      field.dispatchEvent(new Event('change', { bubbles: true }))
    })
    dom.type('finished-pick-alt', '  ')
    await dom.submit('Add and use this picture')
    expect(dom.text()).toContain('Describe the picture in a few words')
    expect(dom.writes()).toHaveLength(0)
  })

  it('says so when the picture is gone, and is not offered to a viewer', async () => {
    await open(waiting())
    dom.replies.push({ status: 200, body: library([FIN(1)]) })
    await dom.click('Use a finished picture')
    ;(dom.host.querySelector(`[data-photo="${FIN(1).id}"]`) as HTMLButtonElement).click()
    await dom.settle()
    dom.replies.push({
      status: 409,
      body: {
        error: {
          code: 'photo_not_available',
          message: 'That picture is not in your library any more. Choose another.',
        },
      },
    })
    await dom.click('Use this picture')
    expect(dom.text()).toContain('That picture is not in your library any more.')
    dom.stop()
    dom.start()
    dom.replies.push({ status: 200, body: itemOf(waiting()) })
    await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, sessionAs('viewer'))
    expect(dom.buttons('Use a finished picture')).toHaveLength(0)
  })
})

describe('the finished picture in its phone frame', () => {
  const finishedVersion = () =>
    postVersion({
      provenance: {
        ...(postVersion().provenance as Record<string, unknown>),
        visual: { headline: 'H', subline: null, photo: false, finished: true, finishedId: 'e0' },
      },
    })

  it('says it is the owner own picture, that the platform did not check its words, and asks for a check', () => {
    const html = review(finishedVersion())
    expect(html).toContain('Your own finished picture')
    expect(html).toContain('The words in the picture were put there by you; the platform did not check them')
    expect(html).toContain('Check the words in the picture yourself.')
    expect(html).toContain('data-picture="check-words"')
    // It is no AI picture and no picture made by code, and says neither.
    expect(html).not.toContain('no AI image')
    expect(html).not.toContain('Picture made by code')
    expect(html).not.toContain('Your own photo')
  })

  it('shows no such words for an ordinary post', () => {
    const html = review(postVersion())
    expect(html).not.toContain('Check the words in the picture yourself')
    expect(html).not.toContain('Your own finished picture')
  })
})

describe('the look of the post review', () => {
  const long = 'A long caption about paint protection. '.repeat(8)
  const withCaption = (caption: string) =>
    postVersion({ payload: { ...postVersion().payload, caption } as Version['payload'] })

  it('folds a long caption behind Read the whole caption, with the whole text still in the page', () => {
    const html = review(withCaption(long))
    expect(html).toContain('Read the whole caption')
    expect(html).toContain('class="phone-caption clamped"')
    expect(html).toContain(long.trim())
    expect(html).toContain('aria-expanded="false"')
  })

  it('shows a short caption as it is, with no fold', () => {
    const html = review(postVersion())
    expect(html).not.toContain('Read the whole caption')
    expect(html).not.toContain('clamped')
  })

  it('has one primary button, Approve, and the rest smaller', () => {
    const html = review(postVersion())
    const bar = html.slice(html.indexOf('post-actions'))
    expect([...bar.matchAll(/class="btn primary"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(['Approve'])
    for (const label of ['Ask for changes', 'Edit', 'Reject', 'Comment'])
      expect(bar).toMatch(new RegExp(`class="btn sm[^"]*"[^>]*>${label}<`))
  })

  it('makes Edit the one primary button when the post failed its checks and cannot be approved', () => {
    const html = review(postVersion({ state: 'check_failed' }))
    const bar = html.slice(html.indexOf('post-actions'))
    expect([...bar.matchAll(/class="btn primary"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(['Edit'])
  })

  it('opens and closes the fold on the screen', async () => {
    const dom = new Dom()
    dom.start()
    try {
      dom.replies.push({ status: 200, body: itemOf(withCaption(long)) })
      await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, sessionAs('owner'))
      expect(dom.host.querySelector('.phone-caption')?.className).toContain('clamped')
      await dom.click('Read the whole caption')
      expect(dom.host.querySelector('.phone-caption')?.className).not.toContain('clamped')
      expect(dom.button('Show less').getAttribute('aria-expanded')).toBe('true')
      await dom.click('Show less')
      expect(dom.host.querySelector('.phone-caption')?.className).toContain('clamped')
    } finally {
      dom.stop()
    }
  })
})

describe('after a decision the screen answers where the person is looking', () => {
  const item = (state: Version['state']) => itemOf(postVersion({ state }))
  const render = (state: Version['state'], busy = false, approving = false) => {
    const noop = () => {}
    return renderToStaticMarkup(
      <ItemReview
        brandId={brandId}
        item={item(state)}
        canDecide
        busy={busy}
        approving={approving}
        notice={null}
        error={null}
        onApprove={noop}
        onReject={noop}
        onComment={noop}
        onAskChanges={noop}
        onEdit={noop}
        onEditPost={noop}
        onUndo={noop}
      />,
    )
  }

  it('says what became of a version that no longer waits, instead of "You are deciding on"', () => {
    for (const [state, words] of [
      ['rejected', 'Rejected. The reason is kept with the decision.'],
      ['superseded', 'Replaced by a newer version.'],
      [
        'approved',
        'Approved. Post it by hand, then press &quot;I posted it&quot;. You can take the approval back until then.',
      ],
    ] as const) {
      const html = render(state)
      expect(html, state).toContain(words)
      expect(html, state).not.toContain('You are deciding on')
    }
    expect(render('awaiting_approval')).toContain('You are deciding on version 1')
    expect(render('awaiting_approval')).toContain(
      'Approving covers this caption and picture, exactly as shown. Any change needs a new approval.',
    )
  })

  it('shows Approving… on the Approve button while a decision is on its way', () => {
    expect(render('awaiting_approval', true, true)).toContain('Approving…')
    expect(render('awaiting_approval', true, false)).not.toContain('Approving…')
    expect(render('awaiting_approval', false)).not.toContain('Approving…')
  })

  it('brings the notice into view and puts the focus on it, and the bar shows the result', async () => {
    const dom = new Dom()
    dom.start()
    const seen = vi.fn()
    Element.prototype.scrollIntoView = seen
    try {
      dom.replies.push({ status: 200, body: item('awaiting_approval') })
      await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, sessionAs('owner'))
      dom.replies.push({ status: 201, body: { approvalId: 'ap-1' } }, { status: 200, body: item('approved') })
      await dom.click('Approve')
      const notice = dom.host.querySelector('[role="status"]') as HTMLElement
      expect(notice.textContent).toContain('Approved. It is ready to post')
      expect(seen).toHaveBeenCalled()
      expect(document.activeElement).toBe(notice)
      expect(dom.host.querySelector('.actionbar')?.textContent).toContain(
        'Approved. Post it by hand, then press "I posted it". You can take the approval back until then.',
      )
      expect(dom.host.querySelector('.actionbar')?.textContent).not.toContain('You are deciding on')
    } finally {
      dom.stop()
    }
  })
})

// Manual posting: the hand-off of an approved post, and "I posted it".
describe('ready to post', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())
  const open = async (version: Version, role: 'approver' | 'owner' | 'viewer' = 'approver') => {
    dom.replies.push({ status: 200, body: itemOf(version) })
    await dom.mount(<ItemScreen brandId={brandId} itemId={ITEM} />, sessionAs(role))
  }
  const approved = (over: Partial<Version> = {}) => postVersion({ state: 'approved', ...over })
  const posted = () =>
    postVersion({
      state: 'published',
      manualPost: {
        postedAt: '2026-12-13T13:10:00.000Z',
        link: 'https://www.instagram.com/p/xyz/',
        recordedBy: 'u1',
      },
    })
  const panel = () => dom.host.querySelector('[data-testid="ready-to-post"]') as HTMLElement

  it('shows the picture to download, the whole text, the steps and "I posted it" for an approved post', async () => {
    await open(approved())
    expect(panel().textContent).toContain('Ready to post')
    const download = [...panel().querySelectorAll('a')].find((a) => a.textContent === 'Download the picture')!
    expect(download.getAttribute('href')).toBe(
      `/api/v1/brands/${brandId}/content/${ITEM}/versions/${V1}/post-picture`,
    )
    expect(download.hasAttribute('download')).toBe(true)
    expect(panel().textContent).toContain('1080 by 1080, square')
    const text = dom.field('ready-text') as HTMLTextAreaElement
    expect(text.value).toBe('Protect your paint for years.\n\nBook a slot today\n\n#coating')
    expect(panel().textContent).toContain('Open Instagram and start a new post.')
    expect(panel().textContent).toContain('Upload the picture you downloaded.')
    expect(panel().textContent).toContain('Paste the caption you copied')
    expect(dom.button('I posted it')).toBeTruthy()
    expect(dom.host.querySelector('.page-head .tag')?.textContent).toBe('Ready to post')
    expect(dom.text()).toContain('Post it by hand')
  })

  it('says the tall shape when the picture was drawn that way', async () => {
    const tall = approved()
    tall.provenance = { ...(tall.provenance as object), visual: { photo: true, aspect: 'portrait' } }
    await open(tall)
    expect(panel().textContent).toContain('1080 by 1350, the tall 4:5 shape')
  })

  it('shows nothing of it while the post waits, and no button to a viewer', async () => {
    await open(postVersion())
    expect(panel()).toBeNull()
    dom.stop()
    dom.start()
    await open(approved(), 'viewer')
    expect(panel()).not.toBeNull()
    expect(dom.buttons('I posted it')).toHaveLength(0)
    expect(dom.buttons('Copy the caption')).toHaveLength(1)
  })

  it('copies the caption in one press and says so', async () => {
    const write = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
    await open(approved())
    await dom.click('Copy the caption')
    expect(write).toHaveBeenCalledWith('Protect your paint for years.\n\nBook a slot today\n\n#coating')
    expect(dom.text()).toContain('Caption copied')
  })

  it('offers the link only when the post has one', async () => {
    await open(approved())
    expect(dom.buttons('Copy the link')).toHaveLength(0)
    dom.stop()
    dom.start()
    const write = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
    const withLink = approved()
    withLink.payload = { ...withLink.payload, caption: 'Read more at https://aztek.example/care.' }
    await open(withLink)
    await dom.click('Copy the link')
    expect(write).toHaveBeenCalledWith('https://aztek.example/care')
  })

  it('records "I posted it" with the hash that was shown, the time and the link, then shows it as posted', async () => {
    await open(approved())
    await dom.click('I posted it')
    expect((dom.field('posted-when') as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    dom.type('posted-when', '2026-12-13T18:40')
    dom.type('posted-link', 'https://www.instagram.com/p/xyz/')
    dom.replies.push(
      {
        status: 201,
        body: {
          versionId: V1,
          state: 'published',
          postedAt: '2026-12-13T13:10:00.000Z',
          link: 'https://www.instagram.com/p/xyz/',
        },
      },
      { status: 200, body: itemOf(posted()) },
    )
    await dom.submit('Save: I posted it')
    const write = dom.writes()[0]!
    expect(write.url).toContain(`/content/${ITEM}/versions/${V1}/mark-posted`)
    expect(write.body).toEqual({
      hash: approved().hash,
      hash_scheme: 'cv1',
      postedAt: '2026-12-13T13:10:00.000Z',
      link: 'https://www.instagram.com/p/xyz/',
    })
    expect(dom.text()).toContain('Marked as posted')
    expect(dom.host.querySelector('[data-testid="posted"]')?.textContent).toContain(
      'Posted on 13 Dec 6:40 pm',
    )
    expect(dom.buttons('Not posted after all')).toHaveLength(1)
    expect(dom.buttons('Approve')).toHaveLength(0)
    expect(dom.host.querySelector('.page-head .tag')?.textContent).toBe('Posted')
  })

  it('sends no link when none is given, and refuses a link that is not https before sending anything', async () => {
    await open(approved())
    await dom.click('I posted it')
    dom.type('posted-link', 'http://insecure.example/x')
    await dom.submit('Save: I posted it')
    expect(dom.writes()).toHaveLength(0)
    expect(dom.text()).toContain('The link must start with https://')
    dom.type('posted-link', '')
    dom.replies.push(
      {
        status: 201,
        body: { versionId: V1, state: 'published', postedAt: '2026-12-13T13:10:00.000Z', link: null },
      },
      { status: 200, body: itemOf(posted()) },
    )
    await dom.submit('Save: I posted it')
    expect(Object.keys(dom.writes()[0]!.body as object).sort()).toEqual(['hash', 'hash_scheme', 'postedAt'])
  })

  it("shows the core's sentence when marking is refused, and reloads when the post changed", async () => {
    await open(approved())
    await dom.click('I posted it')
    dom.replies.push(
      {
        status: 400,
        body: {
          error: { code: 'posted_in_future', message: 'The time you posted it cannot be in the future.' },
        },
      },
      { status: 200, body: itemOf(approved()) },
    )
    await dom.submit('Save: I posted it')
    expect(dom.text()).toContain('The time you posted it cannot be in the future.')
    dom.replies.push(
      { status: 409, body: { error: { code: 'stale_hash', message: 'x' } } },
      { status: 200, body: itemOf(approved({ hash: 'sha256:' + '9'.repeat(64) })) },
    )
    await dom.submit('Save: I posted it')
    expect(dom.text()).toContain('This post changed while you were looking.')
    expect(dom.text()).toContain('nothing was recorded')
  })

  it('takes "posted" back with "Not posted after all", and the post is ready again', async () => {
    await open(posted())
    expect(dom.buttons('Undo approval')).toHaveLength(0)
    dom.replies.push(
      { status: 201, body: { versionId: V1, state: 'approved', postedAt: null, link: null } },
      { status: 200, body: itemOf(approved()) },
    )
    await dom.click('Not posted after all')
    expect(dom.writes()[0]?.url).toContain(`/content/${ITEM}/versions/${V1}/unmark-posted`)
    expect(dom.writes()[0]?.body).toEqual({})
    expect(dom.text()).toContain('Not posted after all. The post is ready to post again.')
    expect(panel()).not.toBeNull()
  })
})
