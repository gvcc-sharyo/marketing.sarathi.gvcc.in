// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ItemReview } from '../src/screens/ItemReview'
import type { ContentItem } from '../src/screens/item-actions'
import { Dom, sessionAs } from './dom-support'

// Every form opened from the action bar is brought into view and its first field takes the focus, so a press on
// Reject (or Comment, Ask for changes, Edit, ...) visibly answers instead of opening a form far below the bar.

const brandId = '6c77c301-7cb4-4c81-8551-1a0fbe6dce41'
const item: ContentItem = {
  id: 'a0000000-0000-4000-8000-000000000001',
  kind: 'social_post',
  currentVersionId: 'b0000000-0000-4000-8000-000000000001',
  createdAt: '2026-12-07T10:00:00.000Z',
  versions: [
    {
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
      },
      createdBy: { kind: 'agent', userId: null, runId: 'c0000000-0000-4000-8000-000000000001' },
      createdAt: '2026-12-07T10:00:00.000Z',
      checks: [],
      changeRequest: null,
    },
  ],
}

describe('the forms of the action bar', () => {
  const dom = new Dom()
  let scrolled: HTMLElement[] = []
  beforeEach(() => {
    dom.start()
    scrolled = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this as HTMLElement)
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    dom.stop()
  })
  const noop = () => {}
  const mount = () =>
    dom.mount(
      <ItemReview
        brandId={brandId}
        item={item}
        canDecide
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
        onReplacePhoto={noop}
        onUseFinished={noop}
      />,
      sessionAs('owner'),
    )

  it.each([
    ['Reject', 'reject-reason'],
    ['Comment', 'comment-text'],
    ['Ask for changes', 'changes-text'],
  ])('%s opens its form in view with the first field focused', async (label, field) => {
    await mount()
    expect(scrolled).toHaveLength(0)
    await dom.click(label)
    expect(scrolled.length).toBeGreaterThan(0)
    expect(document.activeElement).toBe(dom.field(field))
  })

  it('Edit, Replace the photo and Use a finished picture are brought into view and focused too', async () => {
    await mount()
    for (const label of ['Edit', 'Replace the photo', 'Use a finished picture']) {
      scrolled = []
      await dom.click(label)
      expect(scrolled.length, label).toBeGreaterThan(0)
      const panel = scrolled[0]!
      expect(panel.contains(document.activeElement), label).toBe(true)
      expect(document.activeElement).not.toBe(document.body)
      await dom.click(label)
    }
  })

  it('says what to do while the reject button is disabled, and stops when a reason is written', async () => {
    await mount()
    await dom.click('Reject')
    expect(dom.text()).toContain('Write why, then press Reject.')
    expect(dom.button('Reject version 1').disabled).toBe(true)
    dom.type('reject-reason', 'Off brand')
    expect(dom.text()).not.toContain('Write why, then press Reject.')
    expect(dom.button('Reject version 1').disabled).toBe(false)
  })
})
