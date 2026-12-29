// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarScreen } from '../src/screens/Calendar'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => `/b/${brandId}/calendar`,
}))

const base = `/api/v1/brands/${brandId}/content`
const itemId = 'a0000000-0000-4000-8000-0000000000aa'
const TODAY = '2026-12-08' // a Tuesday; the week starts Monday 7 December

const slot = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  channel: 'instagram',
  day: '2026-12-09',
  theme: 'Coatings',
  topic: 'Why the film matters',
  state: 'planned',
  reason: null,
  itemId: null,
  ...over,
})
const week = (weekStart: string, slots: unknown[], id = 'p1') => ({ id, weekStart, slots, planNote: null })
const plans = (...weeks: unknown[]) => ({ autoPlan: false, autoPlanNote: null, plans: weeks })
const refusal = (status: number, code: string, message: string) => ({
  status,
  body: { error: { code, message } },
})

describe('planning from the Calendar, driven', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  const open = async (body: unknown, role: 'owner' | 'brand_admin' | 'approver' = 'owner') => {
    dom.replies.unshift({ status: 200, body })
    await dom.mount(<CalendarScreen brandId={brandId} today={TODAY} />, sessionAs(role))
  }

  it('plans next week for the owner, says how many posts, and shows the new plan', async () => {
    await open(plans())
    dom.replies.push(
      { status: 201, body: { planId: 'p1', slots: 3, alreadyPlanned: false } },
      { status: 200, body: plans(week('2026-12-14', [slot({ day: '2026-12-15' })])) },
    )
    await dom.click('Plan next week')
    expect(dom.writes()).toEqual([{ url: `${base}/plan`, method: 'POST', body: {} }])
    expect(dom.text()).toContain('The week is planned: 3 posts.')
    expect(dom.text()).toContain('Why the film matters')
  })

  it('says so when the week was already planned', async () => {
    await open(plans(week('2026-12-07', [slot()])))
    dom.replies.push(
      { status: 200, body: { planId: 'p1', slots: 3, alreadyPlanned: true } },
      { status: 200, body: plans(week('2026-12-07', [slot()])) },
    )
    await dom.click('Plan next week')
    expect(dom.text()).toContain('That week was already planned. Nothing new was added.')
  })

  it.each([
    [409, 'no_brief', 'The strategy brief is not approved yet.'],
    [409, 'brand_stopped', 'This brand is stopped, so nothing can be planned.'],
    [503, 'queue_busy', 'Too much work is waiting. Try again in a few minutes.'],
  ])('shows the refusal %s %s in its own plain words', async (status, code, message) => {
    await open(plans())
    dom.replies.push(refusal(status, code, message))
    await dom.click('Plan next week')
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(message)
  })

  it('turns the plan-by-itself switch on with a PUT, and shows its answer', async () => {
    await open(plans())
    dom.replies.push({ status: 200, body: { autoPlan: true } })
    const toggle = dom.host.querySelector<HTMLInputElement>('input[role="switch"]')!
    expect(toggle.checked).toBe(false)
    act(() => toggle.click())
    await dom.settle()
    expect(dom.writes()).toEqual([{ url: `${base}/auto-plan`, method: 'PUT', body: { enabled: true } }])
    expect(dom.host.querySelector<HTMLInputElement>('input[role="switch"]')!.checked).toBe(true)
  })

  it('shows the switch back off and says why when the change is refused', async () => {
    await open(plans())
    dom.replies.push(refusal(403, 'forbidden', 'x'))
    act(() => dom.host.querySelector<HTMLInputElement>('input[role="switch"]')!.click())
    await dom.settle()
    expect(dom.host.querySelector<HTMLInputElement>('input[role="switch"]')!.checked).toBe(false)
    expect(dom.host.querySelector('[role="alert"]')).not.toBeNull()
  })

  it.each(['brand_admin', 'approver'] as const)(
    'gives a %s no plan button and a read-only switch state',
    async (role) => {
      await open({ ...plans(week('2026-12-07', [slot()])), autoPlan: true }, role)
      expect(dom.buttons('Plan next week')).toHaveLength(0)
      expect(dom.host.querySelector('input[role="switch"]')).toBeNull()
      expect(dom.text()).toContain('Planning every week by itself: on')
    },
  )

  it('shows why the weekly plan did not run', async () => {
    await open({
      ...plans(),
      autoPlan: true,
      autoPlanNote: 'No strategy brief is approved yet, so nothing was planned.',
    })
    expect(dom.text()).toContain('No strategy brief is approved yet, so nothing was planned.')
  })
})

describe('the Calendar screen, driven', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  const open = async (body: unknown, role: 'owner' | 'brand_admin' | 'approver' | 'viewer' = 'approver') => {
    dom.replies.unshift({ status: 200, body })
    await dom.mount(<CalendarScreen brandId={brandId} today={TODAY} />, sessionAs(role))
  }
  const day = (iso: string) => dom.host.querySelector(`[data-day="${iso}"]`)!

  it('shows the week of today, each slot under its own day, with plain state words', async () => {
    await open(
      plans(
        week('2026-12-07', [
          slot({ id: 'a', day: '2026-12-07', topic: 'Monday topic', state: 'in_production' }),
          slot({ id: 'b', day: '2026-12-09', topic: 'Wednesday topic', state: 'awaiting_approval', itemId }),
          slot({ id: 'c', day: '2026-12-09', channel: 'linkedin', topic: 'Other topic', state: 'approved' }),
          slot({
            id: 'd',
            day: '2026-12-11',
            topic: 'Friday topic',
            state: 'needs_decision',
            reason: 'Four tries failed.',
          }),
        ]),
      ),
    )
    expect(dom.calls[0]).toMatchObject({ method: 'GET', url: `${base}/plan` })
    expect(dom.text()).toContain('Week of 7 December 2026')
    expect(day('2026-12-07').textContent).toContain('Monday topic')
    expect(day('2026-12-07').textContent).toContain('Being written')
    expect(day('2026-12-09').textContent).toContain('Wednesday topic')
    expect(day('2026-12-09').textContent).toContain('Waiting for you')
    expect(day('2026-12-09').textContent).toContain('LinkedIn')
    expect(day('2026-12-09').textContent).toContain('Ready to post')
    expect(day('2026-12-11').textContent).toContain('Needs your decision')
    expect(day('2026-12-11').textContent).toContain('Four tries failed.')
    expect(dom.host.querySelectorAll('[data-day]')).toHaveLength(7)
    expect(dom.text()).not.toMatch(/in_production|awaiting_approval|needs_decision/)
    expect(dom.text()).toContain('Posts are posted by hand for now')
  })

  it('opens a slot that has a post, and only that one', async () => {
    await open(
      plans(week('2026-12-07', [slot({ id: 'a', itemId }), slot({ id: 'b', topic: 'No post yet' })])),
    )
    const links = [...dom.host.querySelectorAll('a')].filter((a) => a.textContent === 'Open')
    expect(links).toHaveLength(1)
    expect(links[0]!.getAttribute('href')).toBe(`/b/${brandId}/inbox/${itemId}`)
  })

  it('says what is missing and what causes it when the week is empty', async () => {
    await open(plans(week('2026-11-30', [slot({ day: '2026-11-30' })])), 'owner')
    expect(dom.text()).toContain('Week of 7 December 2026')
    expect(dom.text()).toContain(
      'Nothing is planned for this week. Press Plan next week, or switch on planning by itself.',
    )
    expect(dom.text()).toContain('Plan next week')
  })

  it('does not tell a customer to press a button only the platform owner has', async () => {
    await open(plans(week('2026-11-30', [slot({ day: '2026-11-30' })])), 'brand_admin')
    expect(dom.text()).toContain('Nothing is planned for this week yet.')
    expect(dom.text()).not.toContain('Press Plan next week')
  })

  it('opens on the coming week when only that week is planned (Plan the week plans the coming Monday)', async () => {
    await open(plans(week('2026-12-14', [slot({ id: 'n', day: '2026-12-15', topic: 'Coming week post' })])))
    expect(dom.text()).toContain('Week of 14 December 2026')
    expect(dom.text()).toContain('Coming week post')
    expect(dom.text()).not.toContain('Nothing is planned for this week')
    await dom.click('This week')
    expect(dom.text()).toContain('Week of 7 December 2026')
    expect(dom.text()).toContain('Nothing is planned for this week')
  })

  it('moves between weeks with Previous, This week and Next', async () => {
    await open(
      plans(
        week('2026-12-07', [slot({ topic: 'This week post' })], 'p1'),
        week('2026-12-14', [slot({ id: 'n', day: '2026-12-15', topic: 'Next week post' })], 'p2'),
      ),
    )
    expect(dom.text()).toContain('This week post')
    await dom.click('Next')
    expect(dom.text()).toContain('Week of 14 December 2026')
    expect(dom.text()).toContain('Next week post')
    expect(dom.text()).not.toContain('This week post')
    await dom.click('This week')
    expect(dom.text()).toContain('This week post')
    await dom.click('Previous')
    expect(dom.text()).toContain('Week of 30 November 2026')
    expect(dom.text()).toContain('Nothing is planned for this week')
  })

  it('moves a slot with a day picker and shows it under the new day', async () => {
    await open(plans(week('2026-12-07', [slot({ id: 's1', day: '2026-12-09', topic: 'Move me' })])))
    // The picker offers the other days from today on, in plain words; yesterday is not offered.
    const picker = dom.field('move-day-s1') as HTMLSelectElement
    const offered = [...picker.options].map((o) => o.textContent)
    expect(offered).toContain('Friday 11 December')
    expect(offered).not.toContain('Monday 7 December')
    expect(offered).not.toContain('Wednesday 9 December')
    dom.replies.push(
      { status: 200, body: { slotId: 's1', day: '2026-12-11' } },
      {
        status: 200,
        body: plans(week('2026-12-07', [slot({ id: 's1', day: '2026-12-11', topic: 'Move me' })])),
      },
    )
    dom.type('move-day-s1', '2026-12-11')
    await dom.click('Move')
    expect(dom.writes()).toEqual([
      { url: `${base}/slots/s1/move`, method: 'POST', body: { day: '2026-12-11' } },
    ])
    expect(day('2026-12-11').textContent).toContain('Move me')
    expect(day('2026-12-09').textContent).not.toContain('Move me')
  })

  it('says a clash in the core’s own plain words and keeps the slot where it was', async () => {
    await open(plans(week('2026-12-07', [slot({ id: 's1', topic: 'Move me' })])))
    dom.replies.push(
      refusal(409, 'slot_clash', 'Another post about the same thing is already planned for that day.'),
    )
    dom.type('move-day-s1', '2026-12-11')
    await dom.click('Move')
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(
      'Another post about the same thing is already planned for that day.',
    )
    expect(day('2026-12-09').textContent).toContain('Move me')
  })

  it('asks before stopping, says what happens to a waiting post, then shows Stopped', async () => {
    await open(plans(week('2026-12-07', [slot({ id: 's1', state: 'awaiting_approval', itemId })])))
    await dom.click('Stop this slot')
    expect(dom.writes()).toEqual([])
    expect(dom.text()).toContain('The post waiting for you will be closed.')
    expect(dom.text()).toContain('Nothing has been sent.')
    dom.replies.push(
      { status: 200, body: { slotId: 's1', state: 'stopped' } },
      { status: 200, body: plans(week('2026-12-07', [slot({ id: 's1', state: 'stopped' })])) },
    )
    await dom.click('Yes, stop this slot')
    expect(dom.writes()).toEqual([{ url: `${base}/slots/s1/stop`, method: 'POST', body: {} }])
    expect(day('2026-12-09').textContent).toContain('Stopped')
    expect(dom.buttons('Stop this slot')).toHaveLength(0)
  })

  it('says an approved post’s approval is taken back, and Keep it changes nothing', async () => {
    await open(plans(week('2026-12-07', [slot({ id: 's1', state: 'approved', itemId })])))
    await dom.click('Stop this slot')
    expect(dom.text()).toContain('The approved post will be closed and your approval taken back.')
    await dom.click('Keep it')
    expect(dom.writes()).toEqual([])
    expect(dom.buttons('Stop this slot')).toHaveLength(1)
  })

  it('shows a refused stop in the core’s own words', async () => {
    await open(plans(week('2026-12-07', [slot({ id: 's1', state: 'approved', itemId })])))
    await dom.click('Stop this slot')
    dom.replies.push(
      refusal(
        409,
        'already_sent',
        'This post has already been sent or scheduled, so its slot cannot be stopped.',
      ),
    )
    await dom.click('Yes, stop this slot')
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(
      'This post has already been sent or scheduled, so its slot cannot be stopped.',
    )
  })

  it('gives a viewer the calendar and no buttons', async () => {
    await open(plans(week('2026-12-07', [slot({ state: 'awaiting_approval', itemId })])), 'viewer')
    expect(dom.text()).toContain('Why the film matters')
    for (const label of ['Move', 'Stop this slot', 'Write it again', 'Approve'])
      expect(dom.buttons(label)).toHaveLength(0)
    expect(dom.host.querySelector('select')).toBeNull()
  })

  it('offers Write it again to the owner only, on a stopped slot', async () => {
    const body = plans(
      week('2026-12-07', [slot({ id: 's1', state: 'stopped', reason: 'You stopped this slot.' })]),
    )
    await open(body, 'owner')
    expect(dom.buttons('Write it again')).toHaveLength(1)
    dom.replies.push(
      { status: 200, body: { slotId: 's1', state: 'in_production' } },
      { status: 200, body: plans(week('2026-12-07', [slot({ id: 's1', state: 'in_production' })])) },
    )
    await dom.click('Write it again')
    expect(dom.writes()).toEqual([{ url: `${base}/slots/s1/restart`, method: 'POST', body: {} }])
    expect(day('2026-12-09').textContent).toContain('Being written')
  })

  it('does not offer Write it again to an approver', async () => {
    await open(plans(week('2026-12-07', [slot({ state: 'stopped' })])), 'approver')
    expect(dom.buttons('Write it again')).toHaveLength(0)
    expect(dom.text()).toContain('Stopped')
  })

  it('shows what the platform says when the slot could not be written again', async () => {
    await open(plans(week('2026-12-07', [slot({ id: 's1', state: 'stopped' })])), 'owner')
    dom.replies.push(refusal(409, 'week_passed', 'That week has already passed.'))
    await dom.click('Write it again')
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain('That week has already passed.')
  })

  it('says what the platform says for each way a restart can be refused, not a generic failure', async () => {
    const refusals: Array<[number, string, string]> = [
      [503, 'agent_unavailable', 'The writing agents are not released yet.'],
      [409, 'facts_needed', 'Confirm at least one fact first: the posts rest on facts.'],
      [503, 'queue_busy', 'Too much work is waiting. Try again shortly.'],
    ]
    for (const [status, code, message] of refusals) {
      dom.stop()
      dom.start()
      await open(plans(week('2026-12-07', [slot({ id: 's1', state: 'stopped' })])), 'owner')
      dom.replies.push(refusal(status, code, message))
      await dom.click('Write it again')
      expect(dom.host.querySelector('[role="alert"]')?.textContent).toBe(message)
    }
  })

  it('does not offer Write it again on a slot the kill switch holds: it is not stopped, it is held', async () => {
    await open(
      plans(
        week('2026-12-07', [
          slot({ id: 's1', state: 'held', reason: 'Stopped by the kill switch.' }),
          slot({ id: 's2', state: 'stopped', topic: 'Really stopped' }),
        ]),
      ),
      'owner',
    )
    expect(dom.text()).toContain('Held by the kill switch')
    expect(dom.text()).not.toMatch(/\bheld\b/)
    // One button only: for the slot the owner stopped.
    expect(dom.buttons('Write it again')).toHaveLength(1)
    // A held slot can still be stopped.
    expect(dom.buttons('Stop this slot')).toHaveLength(1)
  })

  it('says it could not load, and loads again on retry', async () => {
    dom.replies.push(refusal(500, 'internal_error', 'x'), { status: 200, body: plans() })
    await dom.mount(<CalendarScreen brandId={brandId} today={TODAY} />, sessionAs('owner'))
    expect(dom.text()).toContain('Could not load the calendar.')
    await dom.click('Try again')
    expect(dom.text()).toContain('Nothing is planned for this week.')
  })
})

describe('Plan the week again, on the Calendar', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  const stoppedWeek = (canReplan: boolean, extra: unknown[] = []) => ({
    autoPlan: false,
    autoPlanNote: null,
    plans: [
      {
        id: 'p1',
        weekStart: '2026-12-07',
        planNote: null,
        canReplan,
        slots: [slot({ id: 'a', state: 'stopped' }), ...extra],
      },
    ],
  })
  const open = async (body: unknown, role: 'owner' | 'brand_admin' | 'approver' = 'owner') => {
    dom.replies.unshift({ status: 200, body })
    await dom.mount(<CalendarScreen brandId={brandId} today={TODAY} />, sessionAs(role))
  }

  it('offers the button to the owner when the week can be planned again', async () => {
    await open(stoppedWeek(true))
    expect(dom.buttons('Plan the week again')).toHaveLength(1)
    expect(dom.button('Plan the week again').className).toContain('onb-touch')
  })

  it('hides it when any slot is live, and from everyone but the owner', async () => {
    await open(stoppedWeek(false, [slot({ id: 'b', state: 'in_production' })]))
    expect(dom.buttons('Plan the week again')).toHaveLength(0)
    dom.stop()
    dom.start()
    await open(stoppedWeek(true), 'approver')
    expect(dom.buttons('Plan the week again')).toHaveLength(0)
  })

  it('plans the shown week again and reads the calendar again', async () => {
    await open(stoppedWeek(true))
    dom.replies.push(
      { status: 200, body: { planId: 'p1', slots: 1, replanned: true, planNote: null } },
      {
        status: 200,
        body: stoppedWeek(false, [slot({ id: 'n', topic: 'Fresh topic', state: 'in_production' })]),
      },
    )
    await dom.click('Plan the week again')
    expect(dom.writes()).toEqual([
      { url: `${base}/plan/replan`, method: 'POST', body: { weekStart: '2026-12-07' } },
    ])
    expect(dom.text()).toContain('The week is planned again: 1 new post. The stopped ones stay as they were.')
    expect(dom.text()).toContain('Fresh topic')
    expect(dom.buttons('Plan the week again')).toHaveLength(0)
  })

  it('shows a refusal in plain words', async () => {
    await open(stoppedWeek(true))
    dom.replies.push(refusal(409, 'not_replannable', 'Some posts are still live. Stop them first.'))
    await dom.click('Plan the week again')
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain('Some posts are still live.')
  })
})

describe('the Calendar: posted and late', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())
  const open = async (body: unknown) => {
    dom.replies.push({ status: 200, body })
    await dom.mount(<CalendarScreen brandId={brandId} today={TODAY} />, sessionAs('approver'))
  }
  const day = (iso: string) => dom.host.querySelector(`[data-day="${iso}"]`)!

  it('shows a posted slot as Posted with nothing to stop, and a ready slot whose day passed with a gentle note', async () => {
    await open(
      plans(
        week('2026-12-07', [
          slot({ id: 'late', day: '2026-12-07', topic: 'Late one', state: 'approved', itemId }),
          slot({ id: 'soon', day: '2026-12-10', topic: 'Soon one', state: 'approved', itemId }),
          slot({ id: 'done', day: '2026-12-08', topic: 'Done one', state: 'posted', itemId }),
        ]),
      ),
    )
    expect(day('2026-12-08').textContent).toContain('Posted')
    expect(day('2026-12-08').textContent).not.toContain('Stop this slot')
    expect(day('2026-12-07').textContent).toContain('Ready to post')
    expect(day('2026-12-07').textContent).toContain('The day for this one has passed. Post it when you can.')
    expect(day('2026-12-10').textContent).not.toContain('The day for this one has passed')
    expect(dom.host.querySelector('[role="alert"]')).toBeNull()
  })
})

describe('the month, the colour key and the totals', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  const body = plans(
    week(
      '2026-12-07',
      [
        slot({ id: 'a', day: '2026-12-07', state: 'posted' }),
        slot({ id: 'b', day: '2026-12-09', state: 'awaiting_approval' }),
        slot({ id: 'c', day: '2026-12-10', state: 'stopped' }),
      ],
      'p2',
    ),
    week('2026-11-30', [
      slot({ id: 'd', day: '2026-11-30', state: 'posted' }),
      slot({ id: 'e', day: '2026-12-01', state: 'planned', channel: 'facebook' }),
    ]),
  )
  const open = async () => {
    dom.replies.unshift({ status: 200, body })
    await dom.mount(<CalendarScreen brandId={brandId} today={TODAY} />, sessionAs('owner'))
  }

  it('names each colour and totals the posts of this month, leaving stopped ones out', async () => {
    await open()
    const key = [...dom.host.querySelectorAll('[aria-label="Colour key"] .tag')].map((t) => t.textContent)
    expect(key).toEqual(['Planned', 'Being written', 'Waiting for you', 'Ready to post', 'Posted', 'Stopped'])
    const cards = [...dom.host.querySelectorAll('.kpi-row .panel')].map((c) => c.textContent)
    // December: a, b and e; c is stopped and d is November.
    expect(cards).toEqual(['Planned3 posts', 'Posted so far1', 'Waiting for you1'])
  })

  it('shows the whole month, moves month by month, and opens a week from a day', async () => {
    await open()
    await dom.click('Month')
    expect(dom.text()).toContain('December 2026')
    expect(dom.host.querySelectorAll('[data-day]')).toHaveLength(31)
    expect(dom.host.querySelector('[data-day="2026-12-01"]')?.textContent).toContain('Facebook')
    expect(dom.host.querySelector('[data-day="2026-12-09"]')?.textContent).toContain('Waiting for you')
    await dom.click('Previous month')
    expect(dom.text()).toContain('November 2026')
    expect(dom.host.querySelector('[data-day="2026-11-30"]')?.textContent).toContain('Posted')
    await dom.click('Next month')
    await dom.click('1 December')
    expect(dom.text()).toContain('Why the film matters')
    expect(dom.host.querySelector('[data-day="2026-11-30"]')).not.toBeNull()
  })
})
