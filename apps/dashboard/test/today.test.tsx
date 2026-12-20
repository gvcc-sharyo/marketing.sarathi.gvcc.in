// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TodayBlock } from '../src/screens/Today'
import { Dom, brandId, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const T = '2026-12-07T08:00:00.000Z'
const PICTURE = (n: number) => `/api/v1/brands/${brandId}/content/a/versions/b${n}/picture`
const idOf = (n: number) => `a0000000-0000-4000-8000-00000000000${n}`
const versionOf = (n: number) => `b0000000-0000-4000-8000-00000000000${n}`

const card = (n: number, over: Record<string, unknown> = {}) => ({
  itemId: idOf(n),
  versionId: versionOf(n),
  hash: `sha256:${String(n).repeat(64)}`,
  hashScheme: 'cv1',
  kind: 'social_post',
  title: `instagram post: Topic ${n}`,
  caption: `Caption number ${n} for the paint.`,
  hashtags: ['#coating'],
  callToAction: 'Book a slot today',
  channel: 'instagram',
  day: '2026-12-08',
  picture: PICTURE(n),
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

const mountToday = async (body: unknown, role: 'owner' | 'approver' = 'approver') => {
  dom.replies.push({ status: 200, body })
  await dom.mount(
    <TodayBlock brandId={brandId} isOwner={role === 'owner'} canApprove />,
    sessionAs(role === 'owner' ? 'owner' : 'approver'),
  )
}

describe('the Today block: cards', () => {
  it('shows a passed post with its picture, caption, check result, Approve and Look closer', async () => {
    await mountToday(today([card(1)]))
    expect(dom.text()).toContain('instagram post: Topic 1')
    expect(dom.text()).toContain('Caption number 1 for the paint.')
    expect(dom.text()).toContain('Passed all checks')
    expect(dom.text()).toContain('1 post is waiting for you')
    expect(dom.button('Approve')).toBeTruthy()
    const look = [...dom.host.querySelectorAll('a')].find((a) => a.textContent === 'Look closer')
    expect(look?.getAttribute('href')).toBe(`/b/${brandId}/inbox/${idOf(1)}`)
    const img = dom.host.querySelector('img')
    expect(img?.getAttribute('src')).toBe(PICTURE(1))
  })

  it('shows everything the approval covers: the whole caption with its line breaks, the hashtags and the call to action', async () => {
    const long = `${'A long first paragraph about the paint film. '.repeat(8).trim()}\n\nSecond paragraph after a blank line.`
    await mountToday(
      today([card(1, { caption: long, hashtags: ['#coating', '#pune'], callToAction: 'Book a slot today' })]),
    )
    // Nothing is clipped, and the text keeps its line breaks.
    expect(dom.host.querySelector('.today-caption')?.textContent).toBe(long)
    expect(long.length).toBeGreaterThan(140)
    expect(dom.text()).toContain('Hashtags: #coating #pune')
    expect(dom.text()).toContain('What the reader should do: Book a slot today')
  })

  it('shows no hashtag or call-to-action line when the post has none', async () => {
    await mountToday(today([card(1, { hashtags: [], callToAction: null })]))
    expect(dom.text()).not.toContain('Hashtags:')
    expect(dom.text()).not.toContain('What the reader should do')
  })

  it('shows the reason on a card that needs a decision, and no Approve', async () => {
    await mountToday(
      today(
        [card(1, { check: { passed: false, reason: 'It has a second call to action.' }, oneTap: false })],
        {
          bulk: { allowed: true, count: 0 },
        },
      ),
    )
    expect(dom.text()).toContain('Needs your decision: It has a second call to action.')
    expect(dom.buttons('Approve')).toHaveLength(0)
    expect(dom.text()).toContain('Look closer')
  })

  it('says "No photo yet" on a post that has a text picture, and still lets it be approved', async () => {
    await mountToday(
      today([
        card(1, {
          warning:
            'No photo yet. This post uses a text picture because no photo in your library shows its product.',
        }),
        card(2),
      ]),
    )
    const first = dom.host.querySelector('[data-item="a0000000-0000-4000-8000-000000000001"]')!
    const second = dom.host.querySelector('[data-item="a0000000-0000-4000-8000-000000000002"]')!
    expect(first.textContent).toContain('No photo yet')
    expect(second.textContent).not.toContain('No photo yet')
    expect(first.textContent).toContain('Approve')
  })

  it('gives a brief or any card that is not one-tap Look closer only', async () => {
    await mountToday(today([card(1, { kind: 'strategy_brief', title: 'The brief', oneTap: false })]))
    expect(dom.buttons('Approve')).toHaveLength(0)
    expect(dom.text()).toContain('Look closer')
  })

  it('links a slot with no post to the plan instead of an item', async () => {
    await mountToday(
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
    expect(dom.host.querySelector('img')).toBeNull()
  })

  it('shows each picture as an image by address and never puts picture text in the page', async () => {
    await mountToday(today([card(1, { title: '<script>alert(2)</script>' })]))
    expect(dom.host.querySelector('script')).toBeNull()
    expect(dom.host.querySelectorAll('img')).toHaveLength(1)
    expect(dom.host.innerHTML).not.toContain('data:image')
  })

  it('says how many more there are beyond the cards shown', async () => {
    await mountToday(today([card(1)], { more: 4 }))
    expect(dom.text()).toContain('4 more are waiting')
  })
})

describe('the Today block: the bulk button', () => {
  it('appears at two or more posts that passed, and not at one', async () => {
    await mountToday(today([card(1), card(2)]))
    expect(dom.text()).toContain('Approve all that passed (2)')
    dom.stop()
    dom.start()
    await mountToday(today([card(1), card(2, { check: { passed: false, reason: 'x' }, oneTap: false })]))
    expect(dom.text()).not.toContain('Approve all that passed')
  })

  it('asks first, listing the posts, and then approves each against its own hash', async () => {
    await mountToday(today([card(1), card(2)]))
    await dom.click('Approve all that passed (2)')
    expect(dom.writes()).toHaveLength(0)
    expect(dom.text()).toContain('Approve these 2 posts?')
    dom.replies.push({
      status: 200,
      body: {
        approved: [
          { itemId: idOf(1), approvalId: 'p1' },
          { itemId: idOf(2), approvalId: 'p2' },
        ],
        skipped: [],
      },
    })
    await dom.click('Yes, approve these 2')
    expect(dom.writes()).toHaveLength(1)
    expect(dom.writes()[0]?.url).toContain('/content/approve-bulk')
    expect(dom.writes()[0]?.body).toEqual({
      items: [
        { itemId: idOf(1), versionId: versionOf(1), hash: card(1).hash, hash_scheme: 'cv1' },
        { itemId: idOf(2), versionId: versionOf(2), hash: card(2).hash, hash_scheme: 'cv1' },
      ],
    })
    expect(dom.text()).toContain('Approved.')
    expect(dom.buttons('Undo')).toHaveLength(2)
  })

  it('shows each post the question covers with its whole text when there are three or fewer, and says it is approved as shown', async () => {
    await mountToday(today([card(1), card(2, { caption: 'Another caption.\n\nWith a second paragraph.' })]))
    await dom.click('Approve all that passed (2)')
    const asking = dom.host.querySelector('[aria-label="Approve all that passed"]')!
    expect(asking.textContent).toContain('instagram post: Topic 1')
    expect(asking.textContent).toContain('Caption number 1 for the paint.')
    expect(asking.textContent).toContain('With a second paragraph.')
    expect(asking.textContent).toContain('#coating')
    expect(asking.textContent).toContain('Book a slot today')
    expect(asking.textContent).toMatch(/approved exactly as you see it/)
  })

  it('with more than three posts lists the titles, and shows a post text on request', async () => {
    await mountToday(today([card(1), card(2), card(3), card(4)]))
    await dom.click('Approve all that passed (4)')
    const asking = () => dom.host.querySelector('[aria-label="Approve all that passed"]')!
    expect(asking().textContent).toContain('instagram post: Topic 4')
    expect(asking().textContent).not.toContain('Caption number 4 for the paint.')
    expect(dom.buttons('Show text')).toHaveLength(4)
    await dom.click('Show text', 3)
    expect(asking().textContent).toContain('Caption number 4 for the paint.')
    expect(asking().textContent).not.toContain('Caption number 3 for the paint.')
    expect(dom.buttons('Hide text')).toHaveLength(1)
  })

  it('reads Today again when the answer to the bulk approval never came, so the list shows what was decided', async () => {
    await mountToday(today([card(1), card(2)]))
    await dom.click('Approve all that passed (2)')
    dom.replies.push(
      { status: 500, body: { error: { code: 'internal_error', message: 'x' } } },
      { status: 200, body: today([card(2)], { bulk: { allowed: true, count: 1 } }) },
    )
    await dom.click('Yes, approve these 2')
    expect(dom.text()).toContain('That did not work. Try again in a moment.')
    expect(dom.calls.at(-1)).toMatchObject({ method: 'GET', url: expect.stringContaining('/content/today') })
    expect(dom.text()).toContain('1 post is waiting for you')
  })

  it('names what was skipped, in plain words, and refreshes the list', async () => {
    await mountToday(today([card(1), card(2)]))
    await dom.click('Approve all that passed (2)')
    dom.replies.push(
      {
        status: 200,
        body: {
          approved: [{ itemId: idOf(1), approvalId: 'p1' }],
          skipped: [{ itemId: idOf(2), code: 'stale_hash', message: 'It changed since you saw it.' }],
        },
      },
      { status: 200, body: today([card(2, { hash: `sha256:${'9'.repeat(64)}` })]) },
    )
    await dom.click('Yes, approve these 2')
    expect(dom.text()).toContain('1 post was left for you to look at')
    expect(dom.text()).toContain('instagram post: Topic 2: It changed since you saw it.')
    expect(dom.calls.at(-1)?.method).toBe('GET')
  })

  it('can be cancelled without sending anything', async () => {
    await mountToday(today([card(1), card(2)]))
    await dom.click('Approve all that passed (2)')
    await dom.click('Cancel')
    expect(dom.writes()).toHaveLength(0)
    expect(dom.text()).toContain('Approve all that passed (2)')
  })
})

describe('the Today block: approve and undo', () => {
  it('approves the card with its own hash, then offers Undo for the rest of the visit', async () => {
    await mountToday(today([card(1), card(2)]))
    dom.replies.push({ status: 201, body: { approvalId: 'ap1' } })
    await dom.click('Approve', 1)
    expect(dom.writes()[0]?.url).toContain(`/content/${idOf(2)}/versions/${versionOf(2)}/approve`)
    expect(dom.writes()[0]?.body).toEqual({ hash: card(2).hash, hash_scheme: 'cv1' })
    expect(dom.text()).toContain('Approved.')
    expect(dom.buttons('Undo')).toHaveLength(1)
    expect(dom.buttons('Approve')).toHaveLength(1)
  })

  it('Undo calls the undo route, then reads Today again so the post is back waiting', async () => {
    await mountToday(today([card(1)]))
    dom.replies.push({ status: 201, body: { approvalId: 'ap1' } })
    await dom.click('Approve')
    dom.replies.push(
      { status: 201, body: { versionId: versionOf(5), number: 2, state: 'awaiting_approval', failed: [] } },
      { status: 200, body: today([card(1, { versionId: versionOf(5), hash: `sha256:${'5'.repeat(64)}` })]) },
    )
    await dom.click('Undo')
    expect(dom.writes()[1]?.url).toContain(`/content/${idOf(1)}/versions/${versionOf(1)}/undo`)
    expect(dom.buttons('Approve')).toHaveLength(1)
    expect(dom.text()).not.toContain('Approved.')
  })

  it('shows the core plain message when Undo is refused', async () => {
    await mountToday(today([card(1)]))
    dom.replies.push({ status: 201, body: { approvalId: 'ap1' } })
    await dom.click('Approve')
    dom.replies.push({
      status: 409,
      body: {
        error: {
          code: 'cannot_undo',
          message: 'This post has already been sent or scheduled and can no longer be taken back.',
        },
      },
    })
    await dom.click('Undo')
    expect(dom.text()).toContain(
      'This post has already been sent or scheduled and can no longer be taken back.',
    )
    expect(dom.buttons('Undo')).toHaveLength(1)
  })

  it('on a stale approval says so in plain words and reads Today again', async () => {
    await mountToday(today([card(1)]))
    dom.replies.push(
      { status: 409, body: { error: { code: 'stale_hash', message: 'x' } } },
      { status: 500, body: { error: { code: 'internal_error', message: 'x' } } },
      { status: 200, body: today([card(1, { hash: `sha256:${'7'.repeat(64)}` })]) },
    )
    await dom.click('Approve')
    expect(dom.text()).toContain('It changed since you saw it. The list is up to date now.')
    expect(dom.buttons('Approve')).toHaveLength(1)
  })

  it('shows a plain sentence, not a code, when the platform cannot be reached', async () => {
    await mountToday(today([card(1)]))
    dom.replies.push({ status: 500, body: { error: { code: 'internal_error', message: 'boom' } } })
    await dom.click('Approve')
    expect(dom.text()).toContain('That did not work. Try again in a moment.')
    expect(dom.text()).not.toContain('internal_error')
  })
})

describe('the Today block: when nothing waits', () => {
  it('says posts are being written, and when they appear', async () => {
    await mountToday(today([], { beingWritten: 2, bulk: { allowed: true, count: 0 } }))
    expect(dom.text()).toContain(
      'Nothing is waiting for you yet. 2 posts are being written; they appear here when the checks pass.',
    )
  })

  it('says nothing is planned, and gives the owner the button', async () => {
    await mountToday(today([], { plannedThisWeek: false }), 'owner')
    expect(dom.text()).toContain(
      'Nothing is planned for the coming week. Press Plan next week, or switch on planning by itself.',
    )
    expect(dom.button('Plan next week')).toBeTruthy()
  })

  it('gives someone who is not the owner the sentence without the button', async () => {
    await mountToday(today([], { plannedThisWeek: false }))
    expect(dom.text()).toContain('Nothing is planned for the coming week.')
    expect(dom.buttons('Plan next week')).toHaveLength(0)
  })

  it('says new posts appear after the weekly plan when all is quiet', async () => {
    await mountToday(today([]))
    expect(dom.text()).toContain(
      'Nothing is waiting for you. New posts appear here after the weekly plan is written and checked.',
    )
  })

  it('shows why the weekly plan did not run', async () => {
    await mountToday(
      today([], { autoPlanNote: 'No strategy brief is approved yet, so nothing was planned.' }),
    )
    expect(dom.text()).toContain('No strategy brief is approved yet, so nothing was planned.')
  })

  it('Plan the week asks the core to plan and reads Today again', async () => {
    await mountToday(today([], { plannedThisWeek: false }), 'owner')
    dom.replies.push(
      { status: 201, body: { planId: 'p', slots: 3, alreadyPlanned: false } },
      { status: 200, body: today([], { beingWritten: 3 }) },
    )
    await dom.click('Plan next week')
    expect(dom.writes()[0]?.url).toContain('/content/plan')
    expect(dom.text()).toContain('3 posts are being written')
  })
})

describe('the Today card of a post with a finished picture, and its look', () => {
  it('asks the person to check the words in the picture, without blocking Approve', async () => {
    await mountToday(today([card(1, { finished: true })]))
    expect(dom.text()).toContain('Check the words in the picture yourself.')
    expect(dom.host.querySelector('[data-warning="finished"]')).not.toBeNull()
    expect(dom.button('Approve').disabled).toBe(false)
  })

  it('says nothing about it for an ordinary post', async () => {
    await mountToday(today([card(1)]))
    expect(dom.text()).not.toContain('Check the words in the picture yourself.')
  })

  it('has Approve as the one primary button and Look closer smaller', async () => {
    await mountToday(today([card(1)]))
    expect(dom.host.querySelectorAll('.today-card .btn.primary')).toHaveLength(1)
    expect(dom.button('Approve').className).toContain('primary')
    expect(dom.host.querySelector('.today-card a.btn')?.className).toContain('sm')
  })

  it('folds a long caption behind Read the whole caption and keeps the whole text in the page', async () => {
    const long = 'A long caption about paint protection. '.repeat(8)
    await mountToday(today([card(1, { caption: long })]))
    expect(dom.host.querySelector('.today-caption')?.className).toContain('clamped')
    expect(dom.text()).toContain(long.trim())
    await dom.click('Read the whole caption')
    expect(dom.host.querySelector('.today-caption')?.className).not.toContain('clamped')
  })
})

describe('the Today block: ready to post and posted', () => {
  const ready = (n: number, over: Record<string, unknown> = {}) => ({
    itemId: idOf(n),
    versionId: versionOf(n),
    hash: `sha256:${String(n).repeat(64)}`,
    hashScheme: 'cv1',
    title: `instagram post: Ready ${n}`,
    channel: 'instagram',
    day: '2026-12-09',
    picture: PICTURE(n),
    late: false,
    approvedAt: T,
    ...over,
  })

  it('lists approved posts as the daily to-do, each with a button to the hand-off, and nothing else to press', async () => {
    await mountToday(today([], { ready: [ready(1), ready(2)], readyMore: 0 }))
    const list = dom.host.querySelector('[data-testid="today-ready"]')!
    expect(list.textContent).toContain('Ready to post (2)')
    expect(list.textContent).toContain('instagram post: Ready 1')
    expect(list.textContent).toContain('planned Wed 9 Dec')
    const links = [...list.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toEqual([`/b/${brandId}/inbox/${idOf(1)}`, `/b/${brandId}/inbox/${idOf(2)}`])
    expect(list.querySelectorAll('[data-marker="late"]')).toHaveLength(0)
  })

  it('says, gently, that the day of a late post has passed', async () => {
    await mountToday(today([], { ready: [ready(1, { late: true })] }))
    const note = dom.host.querySelector('[data-marker="late"]')!
    expect(note.textContent).toBe('The day for this one has passed. Post it when you can.')
    expect(dom.host.querySelector('[role="alert"]')).toBeNull()
  })

  it('lists what was posted lately, and shows nothing when there is nothing', async () => {
    await mountToday(
      today([], {
        posted: [
          {
            itemId: idOf(3),
            title: 'instagram post: Done',
            channel: 'instagram',
            day: null,
            postedAt: '2026-12-13T13:10:00.000Z',
            link: null,
          },
        ],
      }),
    )
    const posted = dom.host.querySelector('[data-testid="today-posted"]')!
    expect(posted.textContent).toContain('Posted lately')
    expect(posted.textContent).toContain('instagram post: Done')
    expect(posted.textContent).toContain('Posted on 13 Dec 6:40 pm')
    dom.stop()
    dom.start()
    await mountToday(today([]))
    expect(dom.host.querySelector('[data-testid="today-ready"]')).toBeNull()
    expect(dom.host.querySelector('[data-testid="today-posted"]')).toBeNull()
  })

  it('reads an older reply that has no ready list', async () => {
    const old = today([card(1)])
    await mountToday(old)
    expect(dom.host.querySelector('[data-testid="today-ready"]')).toBeNull()
  })
})
