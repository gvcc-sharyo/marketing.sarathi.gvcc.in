// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SLOT_STATES } from '../src/screens/content-words'
import { ContentScreen } from '../src/screens/Content'
import { SideMenu, menuFor } from '../src/frame/SideMenu'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => `/b/${brandId}/content`,
}))

const path = `/api/v1/brands/${brandId}/content`
const itemId = 'a0000000-0000-4000-8000-0000000000aa'

const slot = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  channel: 'instagram',
  day: '2026-12-07',
  theme: 'Coatings',
  topic: 'Why the film matters',
  state: 'planned',
  reason: null,
  itemId: null,
  ...over,
})
const plan = (slots: unknown[], autoPlan = false, weekStart = '2026-12-07') => ({
  autoPlan,
  plans: slots.length === 0 && weekStart === '' ? [] : [{ id: 'p1', weekStart, slots }],
})
const empty = { autoPlan: false, plans: [] }
const refusal = (status: number, code: string, message: string) => ({
  status,
  body: { error: { code, message } },
})

describe('the Content screen, driven', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  const open = async (body: unknown, role: 'owner' | 'brand_admin' | 'approver' = 'owner') => {
    dom.replies.unshift({ status: 200, body })
    await dom.mount(<ContentScreen brandId={brandId} />, sessionAs(role))
  }

  it('says nothing is planned yet when there are no weeks', async () => {
    await open(empty)
    expect(dom.text()).toContain('Nothing is planned yet. Plan the week and the agents will write it.')
    expect(dom.calls[0]).toMatchObject({ method: 'GET', url: `${path}/plan` })
  })

  it('says it could not load, and loads again on retry', async () => {
    dom.replies.push(refusal(500, 'internal_error', 'x'), { status: 200, body: empty })
    await dom.mount(<ContentScreen brandId={brandId} />, sessionAs('owner'))
    expect(dom.text()).toContain('Could not load the content plan.')
    await dom.click('Try again')
    expect(dom.text()).toContain('Nothing is planned yet.')
  })

  it('plans the week, then shows the new plan', async () => {
    await open(empty)
    dom.replies.push(
      { status: 201, body: { planId: 'p1', slots: 3, alreadyPlanned: false } },
      { status: 200, body: plan([slot()]) },
    )
    await dom.click('Plan the week')
    expect(dom.writes()).toEqual([{ url: `${path}/plan`, method: 'POST', body: {} }])
    expect(dom.text()).toContain('The week is planned: 3 posts.')
    expect(dom.text()).toContain('Why the film matters')
  })

  it('says so when the week was already planned', async () => {
    await open(plan([slot()]))
    dom.replies.push(
      { status: 200, body: { planId: 'p1', slots: 3, alreadyPlanned: true } },
      { status: 200, body: plan([slot()]) },
    )
    await dom.click('Plan the week')
    expect(dom.text()).toContain('That week was already planned. Nothing new was added.')
  })

  it('says how many posts are being written again when the week is planned again', async () => {
    await open(plan([slot()]))
    dom.replies.push(
      { status: 200, body: { planId: 'p1', slots: 3, alreadyPlanned: true, restarted: 2 } },
      { status: 200, body: plan([slot()]) },
    )
    await dom.click('Plan the week')
    expect(dom.text()).toContain('2 posts are being written again.')
    expect(dom.text()).not.toContain('already planned')
  })

  it('says it in the singular for one post', async () => {
    await open(plan([slot()]))
    dom.replies.push(
      { status: 200, body: { planId: 'p1', slots: 3, alreadyPlanned: true, restarted: 1 } },
      { status: 200, body: plan([slot()]) },
    )
    await dom.click('Plan the week')
    expect(dom.text()).toContain('1 post is being written again.')
  })

  it.each([
    [409, 'no_brief', 'The strategy brief is not approved yet.'],
    [409, 'brand_stopped', 'This brand is stopped, so nothing can be planned.'],
    [409, 'facts_needed', 'No fact is confirmed yet. Confirm facts first.'],
    [409, 'brand_not_active', 'This brand is not active.'],
    [400, 'week_start_invalid', 'That week has already started.'],
    [503, 'agent_unavailable', 'The writers are not available right now.'],
    [503, 'queue_busy', 'Too much work is waiting. Try again in a few minutes.'],
  ])('shows the refusal %s %s in its own plain words', async (status, code, message) => {
    await open(empty)
    dom.replies.push(refusal(status, code, message))
    await dom.click('Plan the week')
    expect(dom.text()).toContain(message)
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(message)
  })

  it('turns the plan-by-itself switch on with a PUT, and shows its answer', async () => {
    await open(empty)
    dom.replies.push({ status: 200, body: { autoPlan: true } })
    const toggle = dom.host.querySelector<HTMLInputElement>('input[role="switch"]')!
    expect(toggle.checked).toBe(false)
    act(() => toggle.click())
    await dom.settle()
    expect(dom.writes()).toEqual([{ url: `${path}/auto-plan`, method: 'PUT', body: { enabled: true } }])
    expect(dom.host.querySelector<HTMLInputElement>('input[role="switch"]')!.checked).toBe(true)
    expect(dom.text()).toContain('Plan every week by itself')
  })

  it('shows the switch back off and says why when the change is refused', async () => {
    await open(empty)
    dom.replies.push(refusal(403, 'forbidden', 'x'))
    act(() => dom.host.querySelector<HTMLInputElement>('input[role="switch"]')!.click())
    await dom.settle()
    expect(dom.host.querySelector<HTMLInputElement>('input[role="switch"]')!.checked).toBe(false)
    expect(dom.host.querySelector('[role="alert"]')).not.toBeNull()
  })

  it.each(['brand_admin', 'approver'] as const)(
    'gives a %s the plan to read, with no plan button and a read-only switch state',
    async (role) => {
      await open(plan([slot()], true), role)
      expect(dom.buttons('Plan the week')).toHaveLength(0)
      expect(dom.host.querySelector('input[role="switch"]')).toBeNull()
      expect(dom.text()).toContain('Planning every week by itself: on')
      expect(dom.text()).toContain('Why the film matters')
    },
  )

  it('shows a non-owner the off state read-only too', async () => {
    await open(plan([slot()], false), 'approver')
    expect(dom.text()).toContain('Planning every week by itself: off')
  })

  it('shows why the weekly plan did not run, and a note about two posts made one', async () => {
    await open({
      autoPlan: true,
      autoPlanNote: 'No strategy brief is approved yet, so nothing was planned.',
      plans: [
        {
          id: 'p1',
          weekStart: '2026-12-07',
          planNote: 'Two posts about Coatings on Tuesday were made one.',
          slots: [slot()],
        },
      ],
    })
    expect(dom.text()).toContain('No strategy brief is approved yet, so nothing was planned.')
    expect(dom.text()).toContain('Two posts about Coatings on Tuesday were made one.')
  })

  it('shows no note when the platform sends none', async () => {
    await open(plan([slot()]))
    expect(dom.host.querySelectorAll('.callout')).toHaveLength(0)
  })

  it('lists each week with day, channel, theme, topic and plain state words, never a code', async () => {
    const slots = (Object.keys(SLOT_STATES) as string[]).map((state, i) =>
      slot({
        id: `s${i}`,
        state,
        topic: `Topic number ${i}`,
        reason: state === 'needs_decision' ? 'The writers could not make a post that passed.' : null,
      }),
    )
    await open(plan(slots))
    const text = dom.text()
    for (const word of [
      'Planned',
      'Being written',
      'Waiting for you',
      'Ready to post',
      'Needs your decision',
      'Stopped',
      'Not approved',
    ])
      expect(text).toContain(word)
    expect(text).toContain('The writers could not make a post that passed.')
    expect(text).toContain('Instagram')
    expect(text).toContain('Monday 7 December')
    expect(text).toContain('Week of 7 December 2026')
    expect(text).not.toMatch(/in_production|awaiting_approval|needs_decision|_/)
  })

  it('links a slot to its item in the inbox only when it has one', async () => {
    await open(
      plan([slot({ id: 'a', itemId, state: 'awaiting_approval' }), slot({ id: 'b', topic: 'Other' })]),
    )
    const links = [...dom.host.querySelectorAll('a')].filter((a) =>
      a.getAttribute('href')?.includes('/inbox/'),
    )
    expect(links).toHaveLength(1)
    expect(links[0]!.getAttribute('href')).toBe(`/b/${brandId}/inbox/${itemId}`)
  })

  it('has a Content entry after the Approval inbox for owner, admin, approver and viewer, not sales', () => {
    const labels = (role: Parameters<typeof menuFor>[0]) => menuFor(role).map((e) => e.label)
    for (const role of ['owner', 'brand_admin', 'approver', 'viewer'] as const) {
      const all = labels(role)
      expect(all).toContain('Content')
      if (all.includes('Approval inbox'))
        expect(all.indexOf('Content')).toBe(all.indexOf('Approval inbox') + 1)
    }
    expect(labels('sales_contact')).not.toContain('Content')
    expect(
      menuFor('owner')
        .find((e) => e.id === 'content')
        ?.path('b1'),
    ).toBe('/b/b1/content')
    expect(SideMenu).toBeTypeOf('function')
  })
})

describe('Plan the week again, on the Content screen', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  const stopped = (over: Record<string, unknown> = {}) => slot({ state: 'stopped', ...over })
  const week = (canReplan: boolean, slots: unknown[]) => ({
    autoPlan: false,
    plans: [{ id: 'p1', weekStart: '2026-12-07', canReplan, slots }],
  })
  const open = async (body: unknown, role: 'owner' | 'brand_admin' | 'approver' = 'owner') => {
    dom.replies.unshift({ status: 200, body })
    await dom.mount(<ContentScreen brandId={brandId} />, sessionAs(role))
  }

  it('offers the button only when the core says the week can be planned again', async () => {
    await open(week(true, [stopped()]))
    expect(dom.buttons('Plan the week again')).toHaveLength(1)
  })

  it.each([false])('hides the button when a post is live (canReplan %s)', async (can) => {
    await open(week(can, [stopped(), slot({ id: 's2', state: 'awaiting_approval' })]))
    expect(dom.buttons('Plan the week again')).toHaveLength(0)
  })

  it.each(['brand_admin', 'approver'] as const)('hides the button from a %s', async (role) => {
    await open(week(true, [stopped()]), role)
    expect(dom.buttons('Plan the week again')).toHaveLength(0)
  })

  it('asks the core to plan again, says what happened, and reads the plan again', async () => {
    await open(week(true, [stopped()]))
    dom.replies.push(
      { status: 200, body: { planId: 'p1', slots: 3, replanned: true, planNote: null } },
      { status: 200, body: week(false, [stopped(), slot({ id: 's2', topic: 'New topic' })]) },
    )
    await dom.click('Plan the week again')
    expect(dom.writes()).toEqual([
      { url: `${path}/plan/replan`, method: 'POST', body: { weekStart: '2026-12-07' } },
    ])
    expect(dom.text()).toContain(
      'The week is planned again: 3 new posts. The stopped ones stay as they were.',
    )
    expect(dom.text()).toContain('New topic')
    expect(dom.buttons('Plan the week again')).toHaveLength(0)
  })

  it('is a phone-sized, labelled button', async () => {
    await open(week(true, [stopped()]))
    const button = dom.button('Plan the week again')
    expect(button.className).toContain('onb-touch')
    expect(button.getAttribute('aria-describedby')).toBe('week-p1')
  })

  it.each([
    [409, 'not_replannable', 'Some posts of this week are still being written. Stop them first.'],
    [409, 'no_new_topics', 'Every topic has been tried.'],
    [409, 'brand_stopped', 'Everything is stopped for this brand.'],
    [409, 'no_brief', 'The strategy brief is not approved yet.'],
  ])('shows the refusal %s %s as sent', async (status, code, message) => {
    await open(week(true, [stopped()]))
    dom.replies.push(refusal(status, code, message), { status: 200, body: week(true, [stopped()]) })
    await dom.click('Plan the week again')
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(message)
  })
})
