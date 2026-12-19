// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { InboxList } from '../src/screens/Inbox'
import { ItemReview } from '../src/screens/ItemReview'
import type { ContentItem, Version } from '../src/screens/item-actions'
import { diffWords } from '../src/screens/word-diff'
import { Dom, sessionAs } from './dom-support'

const brandId = '6c77c301-7cb4-4c81-8551-1a0fbe6dce41'
const T = '2026-12-07T10:00:00.000Z'

const make = (n: number, state: Version['state'], caption: string, over: Partial<Version> = {}): Version => ({
  id: `b0000000-0000-4000-8000-00000000000${n}`,
  number: n,
  state,
  stateChangedAt: T,
  hash: `sha256:${String(n).repeat(64)}`,
  hashScheme: 'cv1',
  payload: {
    kind: 'social_post',
    title: 'instagram post: Paint, protected',
    caption,
    hashtags: ['#coating'],
    call_to_action: 'Book a slot today',
  },
  createdBy: { kind: 'agent', userId: null, runId: 'c0000000-0000-4000-8000-000000000001' },
  createdAt: T,
  checks: [{ name: 'facts_current', kind: 'blocking', passed: true, detail: null, at: T }],
  changeRequest: null,
  ...over,
})

const item = (versions: Version[]): ContentItem => ({
  id: 'a0000000-0000-4000-8000-000000000001',
  kind: 'social_post',
  currentVersionId: versions.at(-1)!.id,
  createdAt: T,
  versions,
})

const three = item([
  make(1, 'rejected', 'Protect your paint for years.', {
    changeRequest: { comment: 'Make it shorter', at: T, by: 'u1' },
  }),
  make(2, 'superseded', 'Protect your paint for many years.'),
  make(3, 'awaiting_approval', 'Protect your paint, with care.'),
])

describe('the words that differ', () => {
  it('marks only the words the other text does not have', () => {
    const d = diffWords('Protect your paint for years', 'Protect your paint, with care')
    expect(d.left.filter((p) => p.changed).map((p) => p.text)).toEqual(['paint', 'for', 'years'])
    expect(d.right.filter((p) => p.changed).map((p) => p.text)).toEqual(['paint,', 'with', 'care'])
    expect(diffWords('same words', 'same words')).toEqual({
      left: [
        { text: 'same', changed: false },
        { text: 'words', changed: false },
      ],
      right: [
        { text: 'same', changed: false },
        { text: 'words', changed: false },
      ],
    })
    expect(diffWords('', 'new words').right.every((p) => p.changed)).toBe(true)
  })
})

describe('the version history of a post', () => {
  const dom = new Dom()
  let reused: [Version, Version][] = []
  beforeEach(() => {
    dom.start()
    reused = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    dom.stop()
  })
  const mount = (it = three, extra: Partial<Parameters<typeof ItemReview>[0]> = {}) =>
    dom.mount(
      <ItemReview
        brandId={brandId}
        item={it}
        canDecide
        busy={false}
        notice={null}
        error={null}
        onApprove={() => {}}
        onReject={() => {}}
        onComment={() => {}}
        onAskChanges={() => {}}
        onEdit={() => {}}
        onEditPost={() => {}}
        onUndo={() => {}}
        onReuse={(a, b) => reused.push([a, b])}
        {...extra}
      />,
      sessionAs('owner'),
    )
  const pick = async (n: number) => {
    const row = [...dom.host.querySelectorAll<HTMLButtonElement>('.hist-pick')].find((b) =>
      b.textContent?.startsWith(`Version ${n}`),
    )!
    row.click()
    await dom.settle()
  }

  it('shows the comment under its version and every version as a button', async () => {
    await mount()
    expect(dom.host.querySelectorAll('.hist-pick')).toHaveLength(3)
    expect(dom.text()).toContain('Change request: "Make it shorter"')
  })

  it('shows an older version labelled, with no way to approve it, and goes back to the newest in one click', async () => {
    await mount()
    expect(dom.text()).toContain('Protect your paint, with care.')
    await pick(2)
    const label = dom.host.querySelector('[data-testid="old-version"]')!
    expect(label.textContent).toContain('Version 2, not the one waiting.')
    expect(dom.text()).toContain('Protect your paint for many years.')
    expect(dom.buttons('Approve')).toHaveLength(0)
    expect(dom.buttons('Reject')).toHaveLength(0)
    expect(dom.text()).toContain('You are looking at version 2. It is not the one waiting for a decision.')
    await dom.click('Back to the newest')
    expect(dom.host.querySelector('[data-testid="old-version"]')).toBeNull()
    expect(dom.text()).toContain('Protect your paint, with care.')
    expect(dom.buttons('Approve')).toHaveLength(1)
    expect(dom.button('Approve').disabled).toBe(false)
  })

  it('uses an older version again against the newest one on screen', async () => {
    await mount()
    await pick(1)
    await dom.click('Use this version again')
    expect(reused).toHaveLength(1)
    expect(reused[0]![0].number).toBe(3)
    expect(reused[0]![1].number).toBe(1)
  })

  it('offers it only while the newest version waits', async () => {
    await mount(item([make(1, 'rejected', 'One.'), make(2, 'approved', 'Two.')]))
    await pick(1)
    expect(dom.buttons('Use this version again')).toHaveLength(0)
    expect(dom.buttons('Approve')).toHaveLength(0)
  })

  it('puts two versions side by side with the differing words marked, and closes it again', async () => {
    await mount()
    await pick(1)
    const compare = dom.host.querySelector<HTMLButtonElement>('button[aria-label="Compare version 3"]')!
    compare.click()
    await dom.settle()
    expect(dom.text()).toContain('Comparing version 1 with version 3')
    expect(dom.host.querySelectorAll('.compare-col')).toHaveLength(2)
    const marked = [...dom.host.querySelectorAll('.compare-words mark')].map((m) => m.textContent)
    expect(marked).toEqual(expect.arrayContaining(['years.', 'with', 'care.']))
    expect(dom.text()).toContain('Comment when changes were asked: "Make it shorter"')
    await dom.click('Close the comparison')
    expect(dom.host.querySelectorAll('.compare-col')).toHaveLength(0)
  })

  it('says the writer is working while the newest version waits for the writer, and names the new version after it', async () => {
    const waiting = item([
      make(1, 'rejected', 'One.', { changeRequest: { comment: 'Shorter', at: T, by: 'u1' } }),
    ])
    await mount(waiting)
    expect(dom.host.querySelector('[data-testid="writer-working"]')?.textContent).toBe(
      'The writer is working on your comment. A new version will appear here and in the inbox.',
    )
    dom.stop()
    dom.start()
    await mount(three)
    expect(dom.host.querySelector('[data-testid="writer-working"]')).toBeNull()
  })

  it('keeps the finished picture and says so, and offers the platform picture with what the comment asked', async () => {
    const kept = make(2, 'awaiting_approval', 'Words.', {
      provenance: {
        source: 'copywriter',
        alternatives: [],
        facts: [],
        picture: true,
        visual: {
          headline: 'H',
          subline: null,
          finished: true,
          finishedKept: true,
          asked: { background: 'light', layout: 'studio' },
        },
      },
    })
    const calls: Version[] = []
    await mount(item([make(1, 'rejected', 'Old.'), kept]), { onUsePlatformPicture: (v) => calls.push(v) })
    const box = dom.host.querySelector('[data-testid="finished-kept"]')!
    expect(box.textContent).toContain('Your finished picture was kept.')
    expect(box.textContent).toContain('a light background')
    expect(box.textContent).toContain('the headline on top with the product centred')
    expect(box.textContent).toContain('To change a finished picture, upload another one')
    await dom.click("Make this post with the platform's own picture instead")
    expect(calls.map((v) => v.number)).toEqual([2])
  })

  it('marks the new version after a comment in the inbox, and only there', () => {
    const row = (afterComment: boolean) => ({
      id: 'a0000000-0000-4000-8000-000000000001',
      kind: 'social_post',
      currentVersionId: 'b0000000-0000-4000-8000-000000000002',
      number: 2,
      state: 'awaiting_approval' as const,
      title: 'A post',
      overdue: false,
      requestedAt: T,
      createdAt: T,
      afterComment,
    })
    const html = (afterComment: boolean) =>
      renderToStaticMarkup(
        <InboxList
          brandId={brandId}
          filter="waiting"
          items={[row(afterComment)]}
          now={Date.parse(T) + 60_000}
        />,
      )
    expect(html(true)).toContain('New version after your comment')
    expect(html(false)).not.toContain('New version after your comment')
  })
})
