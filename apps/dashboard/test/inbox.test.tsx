// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApprovalsScreen } from '../src/screens/Inbox'
import { Dom, brandId, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const T = '2026-12-07T08:00:00.000Z'
const idOf = (n: number) => `a0000000-0000-4000-8000-00000000000${n}`
const versionOf = (n: number) => `b0000000-0000-4000-8000-00000000000${n}`

const card = (n: number, over: Record<string, unknown> = {}) => ({
  itemId: idOf(n),
  versionId: versionOf(n),
  hash: `sha256:${String(n).repeat(64)}`,
  hashScheme: 'cv1',
  kind: 'social_post',
  title: `Instagram: Topic ${n}`,
  caption: `Caption number ${n} for the paint.`,
  hashtags: ['#coating'],
  callToAction: null,
  channel: 'instagram',
  day: '2026-12-31',
  picture: `/api/v1/brands/${brandId}/content/a/versions/b${n}/picture`,
  warning: null,
  check: { passed: true, reason: null },
  waitingSince: T,
  overdue: false,
  oneTap: true,
  ...over,
})

const today = (cards: unknown[], over: Record<string, unknown> = {}) => ({
  cards,
  more: 0,
  bulk: { allowed: true, count: cards.length },
  beingWritten: 0,
  plannedThisWeek: true,
  autoPlan: false,
  autoPlanNote: null,
  ...over,
})

const listed = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'summary',
  currentVersionId: null,
  number: 1,
  state: 'awaiting_approval',
  title: 'Summary of the brief',
  overdue: false,
  requestedAt: '2026-12-20T08:00:00.000Z',
  createdAt: '2026-12-20T08:00:00.000Z',
  ...over,
})

// The three answers the screen reads, in the order it asks: the post cards (not asked of a viewer), the other items
// waiting, and the items whose checks failed.
const mount = async (
  body: unknown,
  role: 'owner' | 'approver' | 'viewer' = 'approver',
  others: { waiting?: unknown[]; failed?: unknown[] } = {},
) => {
  if (role !== 'viewer') dom.replies.push({ status: 200, body })
  dom.replies.push({ status: 200, body: { items: others.waiting ?? [] } })
  dom.replies.push({ status: 200, body: { items: others.failed ?? [] } })
  await dom.mount(
    <ApprovalsScreen brandId={brandId} canApprove={role !== 'viewer'} />,
    sessionAs(role === 'owner' ? 'owner' : role),
  )
}

const EST_ID = 'c0000000-0000-4000-8000-0000000000e1'
const MOVE_ID = 'c0000000-0000-4000-8000-0000000000f1'
const estimateOf = (state: string) => ({
  id: EST_ID,
  ideaId: null,
  method: 'ai_video',
  tool: 'runway',
  title: 'AI video with Runway: Gift box reel',
  detail: 'Three clips of 10 seconds joined.',
  amountInrMicros: '450000000',
  state,
  createdAt: T,
  decidedAt: state === 'waiting' ? null : T,
  madeAt: null,
  contentItemId: null,
  contentVersionId: null,
  makeError: null,
})
const moveOf = (state: string) => ({
  id: MOVE_ID,
  fromPlatform: 'meta',
  toPlatform: 'linkedin',
  amountInr: 1000,
  reason: 'LinkedIn brought more visits for each rupee.',
  state,
  createdAt: T,
  decidedAt: state === 'waiting' ? null : T,
})
// A business admin: the post lists are asked first, then the money section's two.
const mountAdmin = async (body: unknown, estimates: unknown[], moves: unknown[]) => {
  dom.replies.push({ status: 200, body })
  dom.replies.push({ status: 200, body: { items: [] } })
  dom.replies.push({ status: 200, body: { items: [] } })
  dom.replies.push({
    status: 200,
    body: {
      credit: { limitInr: 10000, leftInrMicros: '9000000000', balanceInrMicros: '9500000000' },
      items: estimates,
    },
  })
  dom.replies.push({ status: 200, body: { items: moves } })
  await dom.mount(<ApprovalsScreen brandId={brandId} canApprove mayDecideMoney />, sessionAs('brand_admin'))
}

const checkboxes = () => [...dom.host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]

describe('Approvals', () => {
  it('is titled Approvals and says nothing happens until the owner says yes', async () => {
    await mount(today([card(1)]))
    expect(dom.host.querySelector('h1')?.textContent).toBe('Approvals')
    expect(dom.text()).toContain('Nothing is posted, bought or made until you say yes.')
    expect(dom.text()).toContain('Each yes covers exactly what you see.')
  })

  it('lists posts ready to go with their channel, day, source and Checks passed, and an Open link', async () => {
    await mount(
      today([
        card(1),
        card(2, { video: true, oneTap: false, title: 'Facebook: Our own video', channel: 'facebook' }),
      ]),
    )
    expect(dom.text()).toContain('Posts ready to go')
    expect(dom.text()).toContain('Instagram: Topic 1')
    expect(dom.text()).toContain('31 Dec')
    expect(dom.text()).toContain('Checks passed')
    expect(dom.text()).toContain('your own video')
    const open = [...dom.host.querySelectorAll('a')].filter((a) => a.textContent === 'Open')
    expect(open.map((a) => a.getAttribute('href'))).toEqual([
      `/b/${brandId}/inbox/${idOf(1)}`,
      `/b/${brandId}/inbox/${idOf(2)}`,
    ])
  })

  it('has a box for each post that can be approved here, all ticked, and none for a video', async () => {
    await mount(today([card(1), card(2), card(3, { video: true, oneTap: false })]))
    expect(checkboxes()).toHaveLength(2)
    expect(checkboxes().every((c) => c.checked)).toBe(true)
    expect(dom.button('Approve 2 posts')).toBeTruthy()
    expect(dom.text()).toContain('Open it and watch it before you approve')
  })

  it('counts only the ticked posts on the button, and disables it when none is ticked', async () => {
    await mount(today([card(1), card(2)]))
    const boxes = checkboxes()
    const { act } = await import('react')
    act(() => boxes[0]!.click())
    expect(dom.button('Approve 1 post').disabled).toBe(false)
    act(() => checkboxes()[1]!.click())
    expect(dom.button('Select posts to approve').disabled).toBe(true)
  })

  it('approves the ticked posts at once against the hashes shown, then says where they went, with Undo', async () => {
    await mount(today([card(1), card(2)]))
    dom.replies.push({
      status: 201,
      body: {
        approved: [
          { itemId: idOf(1), approvalId: 'x1' },
          { itemId: idOf(2), approvalId: 'x2' },
        ],
        skipped: [],
      },
    })
    dom.replies.push({ status: 200, body: today([]) })
    await dom.click('Approve 2 posts')
    const write = dom.writes()[0]!
    expect(write.url).toContain('/content/approve-bulk')
    expect(write.body).toEqual({
      items: [
        { itemId: idOf(1), versionId: versionOf(1), hash: `sha256:${'1'.repeat(64)}`, hash_scheme: 'cv1' },
        { itemId: idOf(2), versionId: versionOf(2), hash: `sha256:${'2'.repeat(64)}`, hash_scheme: 'cv1' },
      ],
    })
    expect(dom.text()).toContain('2 posts are approved.')
    expect(dom.text()).toContain('They appear under Ready to post on Home, on the days shown.')
    expect(dom.button('Undo')).toBeTruthy()
  })

  it('takes the approvals back with Undo, post by post', async () => {
    await mount(today([card(1)]))
    dom.replies.push({
      status: 201,
      body: { approved: [{ itemId: idOf(1), approvalId: 'x1' }], skipped: [] },
    })
    dom.replies.push({ status: 200, body: today([]) })
    await dom.click('Approve 1 post')
    dom.replies.push({
      status: 201,
      body: { versionId: versionOf(9), number: 2, state: 'awaiting_approval', failed: [] },
    })
    dom.replies.push({ status: 200, body: today([card(1)]) })
    await dom.click('Undo')
    const undo = dom.writes().find((c) => c.url.endsWith('/undo'))
    expect(undo?.url).toContain(`/content/${idOf(1)}/versions/${versionOf(1)}/undo`)
    expect(dom.text()).not.toContain('are approved')
    expect(dom.text()).toContain('Instagram: Topic 1')
  })

  it('names what the core left for the owner to look at', async () => {
    await mount(today([card(1), card(2)]))
    dom.replies.push({
      status: 201,
      body: {
        approved: [{ itemId: idOf(1), approvalId: 'x1' }],
        skipped: [{ itemId: idOf(2), code: 'stale_hash', message: 'This post changed.' }],
      },
    })
    dom.replies.push({ status: 200, body: today([card(2)]) })
    await dom.click('Approve 2 posts')
    expect(dom.text()).toContain('1 post was left for you to look at:')
    expect(dom.text()).toContain('Instagram: Topic 2: This post changed.')
  })

  it('puts a post whose checks failed under needs a look, with its reason and no box', async () => {
    await mount(
      today([
        card(1),
        card(2, { check: { passed: false, reason: 'It has a second call to action.' }, oneTap: false }),
      ]),
    )
    expect(dom.text()).toContain('Needs a look')
    expect(dom.text()).toContain('Needs your decision: It has a second call to action.')
    expect(checkboxes()).toHaveLength(1)
  })

  it('marks an overdue post gently and keeps strategy briefs out of the post list', async () => {
    await mount(
      today([
        card(1, { overdue: true }),
        card(2, { kind: 'strategy_brief', title: 'The brief', oneTap: false }),
      ]),
    )
    expect(dom.text()).toContain('Overdue')
    expect(dom.text()).toContain('The brief')
    expect(dom.text()).not.toContain('Select posts to approve')
  })

  it('shows Decisions about money, and tells a person who may not decide it who can', async () => {
    await mount(today([card(1)]))
    expect(dom.text()).toContain('Decisions about money')
    expect(dom.text()).toContain('These spend money, so each one needs its own yes.')
    expect(dom.text()).toContain('Only a business admin decides about money.')
  })

  it('says what will appear when nothing waits', async () => {
    await mountAdmin(today([]), [], [])
    expect(dom.text()).toContain('Nothing is waiting for approval')
    expect(dom.text()).toContain('No money decisions are waiting.')
  })

  it('lists a price and a move of ad cap, and sends each yes or not now on its own', async () => {
    await mountAdmin(today([]), [estimateOf('waiting')], [moveOf('waiting')])
    const text = dom.text()
    expect(text).toContain('AI video with Runway: Gift box reel')
    expect(text).toContain(
      'From your AI credit (₹9,500 left, and ₹9,000 more this month within your limit). It is charged when it is made, not before.',
    )
    expect(text).toContain('Move ₹1,000 of ad cap from Meta to LinkedIn')
    expect(dom.buttons('Approve ₹450')).toHaveLength(1)
    expect(dom.buttons('Approve the change')).toHaveLength(1)
    dom.replies.push({ status: 200, body: estimateOf('approved') })
    dom.replies.push({ status: 200, body: { credit: null, items: [estimateOf('approved')] } })
    dom.replies.push({ status: 200, body: { items: [moveOf('waiting')] } })
    await dom.click('Approve ₹450')
    expect(dom.writes().at(-1)?.url).toContain(`/estimates/${EST_ID}/approve`)
    expect(dom.text()).toContain('Approved. Nothing is charged until it is made.')
    dom.replies.push({ status: 200, body: moveOf('declined') })
    dom.replies.push({ status: 200, body: { credit: null, items: [estimateOf('approved')] } })
    dom.replies.push({ status: 200, body: { items: [moveOf('declined')] } })
    await dom.click('Not now')
    expect(dom.writes().at(-1)?.url).toContain(`/cap-suggestions/${MOVE_ID}/decline`)
    expect(dom.text()).toContain('Not now. Nothing changed.')
  })

  it('says a picture made on a yes waits in Approvals, and gives one that was not made a Try again', async () => {
    const POST_ID = 'c0000000-0000-4000-8000-0000000000d1'
    const made = {
      ...estimateOf('made'),
      madeAt: T,
      contentItemId: POST_ID,
      contentVersionId: 'c0000000-0000-4000-8000-0000000000d2',
    }
    const failed = { ...estimateOf('approved'), makeError: 'Everything is stopped for this brand.' }
    await mountAdmin(today([]), [estimateOf('waiting')], [])
    dom.replies.push({ status: 200, body: failed })
    dom.replies.push({ status: 200, body: { credit: null, items: [failed] } })
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.click('Approve ₹450')
    expect(dom.text()).toContain('Approved, but it was not made yet. Nothing is charged.')
    expect(dom.text()).toContain('Everything is stopped for this brand. Nothing is charged until it is made.')
    dom.replies.push({ status: 200, body: made })
    dom.replies.push({ status: 200, body: { credit: null, items: [made] } })
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.click('Try again')
    expect(dom.writes().at(-1)?.url).toContain(`/estimates/${EST_ID}/make`)
    expect(dom.text()).toContain('Made. The post is waiting for your yes in Approvals.')
    expect(dom.host.querySelector(`a[href$="/inbox/${POST_ID}"]`)?.textContent).toBe('Open the post')
    expect(dom.buttons('Try again')).toHaveLength(0)
  })

  it('says an AI photo is being made after a yes, and shows the post when it arrives', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const POST_ID = 'c0000000-0000-4000-8000-0000000000d1'
      const being = { ...estimateOf('approved'), method: 'photo', tool: 'platform' }
      const made = {
        ...being,
        state: 'made',
        madeAt: T,
        contentItemId: POST_ID,
        contentVersionId: 'c0000000-0000-4000-8000-0000000000d2',
      }
      await mountAdmin(today([]), [{ ...being, state: 'waiting' }], [])
      dom.replies.push({ status: 200, body: being })
      dom.replies.push({ status: 200, body: { credit: null, items: [being] } })
      dom.replies.push({ status: 200, body: { items: [] } })
      await dom.click('Approve ₹450')
      expect(dom.text()).toContain('Your photo is being made')
      // The next look finds it made; the page reads the posts again.
      dom.replies.push({ status: 200, body: { credit: null, items: [made] } })
      dom.replies.push({ status: 200, body: { items: [] } })
      dom.replies.push({ status: 200, body: today([card(1, { itemId: POST_ID })]) })
      dom.replies.push({ status: 200, body: { items: [] } })
      dom.replies.push({ status: 200, body: { items: [] } })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(dom.text()).toContain('Made. The post is waiting for your yes in Approvals.')
      expect(dom.text()).toContain('Instagram: Topic 1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the post a yes made in the list above at once, without a reload', async () => {
    const POST_ID = 'c0000000-0000-4000-8000-0000000000d1'
    const made = {
      ...estimateOf('made'),
      madeAt: T,
      contentItemId: POST_ID,
      contentVersionId: 'c0000000-0000-4000-8000-0000000000d2',
    }
    await mountAdmin(today([]), [estimateOf('waiting')], [])
    expect(dom.text()).not.toContain('Instagram: Topic 1')
    dom.replies.push({ status: 200, body: made })
    // The money section reads its two lists again, then the page reads the posts, the others and the failed.
    dom.replies.push({ status: 200, body: { credit: null, items: [made] } })
    dom.replies.push({ status: 200, body: { items: [] } })
    dom.replies.push({ status: 200, body: today([card(1, { itemId: POST_ID })]) })
    dom.replies.push({ status: 200, body: { items: [] } })
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.click('Approve ₹450')
    expect(dom.text()).toContain('Made. The post is waiting for your yes in Approvals.')
    expect(dom.text()).toContain('Instagram: Topic 1')
    expect(dom.calls.filter((c) => c.url.includes('/content/today'))).toHaveLength(2)
  })

  it('shows the plain words when a yes is refused', async () => {
    await mountAdmin(today([]), [estimateOf('waiting')], [])
    dom.replies.push({
      status: 409,
      body: { error: { code: 'over_limit', message: 'This ₹450 is above what is left of your AI limit.' } },
    })
    await dom.click('Approve ₹450')
    expect(dom.text()).toContain('This ₹450 is above what is left of your AI limit.')
  })

  it('gives a viewer no boxes and no Approve button, and only reads what waits', async () => {
    await mount(today([]), 'viewer', {
      waiting: [
        listed('00000000-0000-4000-8000-000000000001', { kind: 'social_post', title: 'Autumn offer' }),
      ],
    })
    expect(checkboxes()).toHaveLength(0)
    expect(dom.buttons('Approve 1 post')).toHaveLength(0)
    expect(dom.text()).toContain('Autumn offer')
    expect(dom.text()).not.toContain('Could not load')
    // The post cards are for those who may approve: a viewer's screen does not ask for them.
    expect(dom.calls.map((c) => c.url).some((u) => u.includes('/content/today'))).toBe(false)
  })

  it('lists what is not a post, and what failed its checks, and does not repeat a post already shown', async () => {
    const shown = card(1)
    await mount(today([shown]), 'approver', {
      waiting: [
        listed('00000000-0000-4000-8000-000000000002'),
        listed(shown.itemId as string, { kind: 'social_post', title: 'Already a card' }),
      ],
      failed: [
        listed('00000000-0000-4000-8000-000000000003', { state: 'check_failed', title: 'Weak claim' }),
      ],
    })
    const text = dom.text()
    expect(text).toContain('Other items waiting')
    expect(text).toContain('Summary of the brief')
    expect(text).toContain('Checks failed')
    expect(text).toContain('Weak claim')
    expect(text).not.toContain('Already a card')
  })

  it('says nothing waits to a viewer when nothing does', async () => {
    await mount(today([]), 'viewer')
    expect(dom.text()).toContain('Nothing is waiting for approval')
  })

  it('links a slot with no post to the plan', async () => {
    await mount(
      today([
        card(1, {
          itemId: null,
          versionId: null,
          hash: null,
          hashScheme: null,
          picture: null,
          oneTap: false,
          check: { passed: false, reason: 'The writer could not finish this one.' },
        }),
      ]),
    )
    const link = [...dom.host.querySelectorAll('a')].find((a) => a.textContent === 'Open the plan')
    expect(link?.getAttribute('href')).toBe(`/b/${brandId}/calendar`)
  })

  it('marks the new version after a comment', async () => {
    await mount(today([card(1, { afterComment: true })]))
    expect(dom.text()).toContain('New version after your comment')
  })
})
