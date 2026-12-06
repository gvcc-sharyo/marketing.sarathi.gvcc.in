import { describe, expect, it } from 'vitest'
import { pausedDays, respectPauseDates, type PlanSlot } from '../src/index.ts'

const WEEK = [
  '2026-12-07',
  '2026-12-08',
  '2026-12-09',
  '2026-12-10',
  '2026-12-11',
  '2026-12-12',
  '2026-12-13',
]
const slot = (day: string, topic = 'Topic', channel = 'instagram'): PlanSlot => ({
  channel,
  day,
  theme: 'Theme',
  topic,
})

describe('pausedDays', () => {
  it.each([
    ['Publish nothing on Tuesdays', ['2026-12-08']],
    ['No posts on Tuesday', ['2026-12-08']],
    ['Nothing goes out on Saturdays and Sundays', ['2026-12-12', '2026-12-13']],
    ['no posting at weekends', ['2026-12-12', '2026-12-13']],
    ['Do not post on 9 December', ['2026-12-09']],
    ['Pause from 9th Dec to 11 December', ['2026-12-09', '2026-12-10', '2026-12-11']],
    ['Pause 9-10 December 2026', ['2026-12-09', '2026-12-10']],
    ['Nothing on December 11', ['2026-12-11']],
    ['Silent on 2026-12-10', ['2026-12-10']],
    ['Silent from 2026-12-09 until 2026-12-10', ['2026-12-09', '2026-12-10']],
    ['Pause on 9 December 2025', []],
    ['Pause during Diwali', []],
  ])('reads "%s"', (text, expected) => {
    expect([...pausedDays([text], WEEK).paused].sort()).toEqual(expected)
  })

  it('lists a rule it could not read as dates, so it can be said out loud', () => {
    expect(pausedDays(['Pause during Diwali'], WEEK).unread).toEqual(['Pause during Diwali'])
    expect(pausedDays(['Publish nothing on Tuesdays'], WEEK).unread).toEqual([])
  })

  it('does not guess at a rule that turns the days around', () => {
    const read = pausedDays(['Post only on Tuesdays'], WEEK)
    expect(read.paused.size).toBe(0)
    expect(read.unread).toEqual(['Post only on Tuesdays'])
  })
})

describe('respectPauseDates', () => {
  it('moves a slot on a paused day to the nearest allowed day, later first, and says so', () => {
    const out = respectPauseDates([slot('2026-12-08', 'Why the film matters')], WEEK, [
      'Publish nothing on Tuesdays',
    ])
    expect(out.slots.map((s) => s.day)).toEqual(['2026-12-09'])
    expect(out.notes).toEqual([
      'The Instagram post about Why the film matters was moved from Tuesday 8 December to Wednesday 9 December because of your pause rule.',
    ])
  })

  it('stays inside Monday to Friday and moves back when nothing later is allowed', () => {
    const out = respectPauseDates([slot('2026-12-11')], WEEK, ['No posts on Fridays'])
    expect(out.slots.map((s) => s.day)).toEqual(['2026-12-10'])
  })

  it('drops a slot when every working day is paused, and says so', () => {
    const out = respectPauseDates([slot('2026-12-08', 'Why the film matters')], WEEK, [
      'Pause from 7 December to 11 December',
    ])
    expect(out.slots).toEqual([])
    expect(out.notes).toEqual([
      'The Instagram post about Why the film matters was left out: every working day of the week is paused.',
    ])
  })

  it('does not move a slot onto a day that already holds the same post', () => {
    const out = respectPauseDates(
      [slot('2026-12-08', 'Same'), slot('2026-12-09', 'Same'), slot('2026-12-10', 'Same')],
      WEEK,
      ['Publish nothing on Tuesdays'],
    )
    // Tuesday's post cannot go to Wednesday (taken); Thursday is taken too; Monday is the nearest free day.
    expect(out.slots.map((s) => s.day).sort()).toEqual(['2026-12-07', '2026-12-09', '2026-12-10'])
  })

  it('changes nothing and says nothing when no day is paused', () => {
    const slots = [slot('2026-12-08'), slot('2026-12-10')]
    expect(respectPauseDates(slots, WEEK, [])).toEqual({ slots, notes: [] })
  })

  it('names a rule it could not read', () => {
    const out = respectPauseDates([slot('2026-12-08')], WEEK, ['Pause during Diwali'])
    expect(out.slots).toHaveLength(1)
    expect(out.notes).toEqual([
      'Your pause rule "Pause during Diwali" could not be read as dates, so it was not applied. Check the days of this week yourself.',
    ])
  })
})
