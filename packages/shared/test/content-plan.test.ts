import { describe, expect, it } from 'vitest'
import { BASELINE_NEEDED, planWeek, replanWeek, type StrategyBrief } from '../src/index.ts'

const F1 = '00000000-0000-4000-8000-0000000000f1'
const brief = (cadence: { channel: string; postsPerWeek: number }[]): StrategyBrief => ({
  positioning: { statement: 'Statement.', paragraph: 'Paragraph.' },
  audiences: [{ name: 'A', needs: 'n', message: 'm', where: 'w' }],
  themes: ['T1', 'T2', 'T3', 'T4'].map((name) => ({ name, why: 'Why.', topics: [`${name} a`, `${name} b`] })),
  channels: [{ channel: 'Instagram', audiences: ['A'], why: 'Why.' }],
  cadence,
  goals: [{ metric: 'M', from: BASELINE_NEEDED, to: '1' }],
  choicesMade: [],
  factIds: [F1],
})
const aztek = brief([
  { channel: 'Instagram', postsPerWeek: 1 },
  { channel: 'Facebook', postsPerWeek: 1 },
])

describe('planWeek', () => {
  it('is deterministic and gives one slot per post, first on Tuesday', () => {
    const a = planWeek(aztek, '2026-12-07')
    expect(planWeek(aztek, '2026-12-07')).toEqual(a)
    expect(a).toHaveLength(2)
    expect(a.map((s) => s.channel).sort()).toEqual(['Facebook', 'Instagram'])
    expect(a[0]?.day).toBe('2026-12-08')
  })

  it('rotates themes over weeks and topics within a theme', () => {
    const names = ['T1', 'T2', 'T3', 'T4']
    const w1 = planWeek(aztek, '2026-12-07')
    const w2 = planWeek(aztek, '2026-12-14')
    const w3 = planWeek(aztek, '2026-12-21')
    const first = names.indexOf(w1[0]?.theme ?? '')
    expect(first).toBeGreaterThanOrEqual(0)
    const at = (n: number) => names[(first + n) % 4]
    expect(w1.map((s) => s.theme)).toEqual([at(0), at(1)])
    expect(w2.map((s) => s.theme)).toEqual([at(2), at(3)])
    expect(w3.map((s) => s.theme)).toEqual([at(0), at(1)])
    // The theme comes round again, so its other topic is next.
    expect(w1[0]?.topic).not.toBe(w3[0]?.topic)
    expect(w3[0]?.topic.startsWith(w3[0]?.theme ?? '?')).toBe(true)
  })

  it('spreads several posts over Monday to Friday', () => {
    const slots = planWeek(brief([{ channel: 'Instagram', postsPerWeek: 3 }]), '2026-12-07')
    expect(slots.map((s) => s.day)).toEqual(['2026-12-08', '2026-12-09', '2026-12-11'])
    const five = planWeek(brief([{ channel: 'Instagram', postsPerWeek: 5 }]), '2026-12-07')
    expect(new Set(five.map((s) => s.day)).size).toBe(5)
    for (const s of five) expect(s.day >= '2026-12-07' && s.day <= '2026-12-11').toBe(true)
  })

  it('gives none for zero posts and refuses a day that is not a Monday', () => {
    expect(planWeek(brief([{ channel: 'Instagram', postsPerWeek: 0 }]), '2026-12-07')).toEqual([])
    expect(() => planWeek(aztek, '2026-12-08')).toThrow()
    expect(() => planWeek(aztek, '2026-02-30')).toThrow()
  })
})

describe('planWeek rounds and replanWeek', () => {
  const two = brief([{ channel: 'Instagram', postsPerWeek: 2 }])

  it('round 0 is the plan as before; a later round carries on through the themes and topics', () => {
    expect(planWeek(two, '2026-12-07', 0)).toEqual(planWeek(two, '2026-12-07'))
    expect(planWeek(two, '2026-12-07', 1).map((s) => s.topic)).not.toEqual(
      planWeek(two, '2026-12-07').map((s) => s.topic),
    )
  })

  it('replanWeek gives slots whose topics were not tried, on the same days', () => {
    const first = planWeek(two, '2026-12-07')
    const again = replanWeek(
      two,
      '2026-12-07',
      first.map((s) => s.topic),
    )
    expect(again).toHaveLength(2)
    expect(again.map((s) => s.day)).toEqual(first.map((s) => s.day))
    for (const s of again) expect(first.map((f) => f.topic)).not.toContain(s.topic)
  })

  it('compares topics without regard to case or spacing', () => {
    const again = replanWeek(
      two,
      '2026-12-07',
      [' t1 a ', 'T2 A'].map((t) => t.toUpperCase()),
    )
    for (const s of again) expect(['T1 A', 'T2 A']).not.toContain(s.topic.toUpperCase())
  })

  it('keeps the first fresh topic for each position and never repeats a topic on a day', () => {
    const again = replanWeek(two, '2026-12-07', ['T1 a'])
    expect(new Set(again.map((s) => `${s.channel}|${s.day}|${s.topic}`)).size).toBe(again.length)
  })

  it('leaves a slot out when every topic of the brief was tried', () => {
    const all = two.themes.flatMap((t) => t.topics)
    expect(replanWeek(two, '2026-12-07', all)).toEqual([])
  })
})
