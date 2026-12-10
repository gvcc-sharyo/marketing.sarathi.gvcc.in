// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { keepIfSame } from '../src/api/same-data'
import { useOverdueAll } from '../src/frame/OverdueWatcher'
import { Dom, sessionAs } from './dom-support'

// A poll that finds nothing new draws nothing again (R137): the page below keeps its place, its open forms and what
// was typed in them.

describe('keepIfSame', () => {
  it('keeps the old object when the new one says the same, and takes the new one when it differs', () => {
    const a = { brands: [{ id: 1 }] }
    expect(keepIfSame(a, { brands: [{ id: 1 }] })).toBe(a)
    const b = { brands: [{ id: 2 }] }
    expect(keepIfSame(a, b)).toBe(b)
    expect(keepIfSame(null as typeof a | null, a)).toBe(a)
  })
})

describe('the overdue poll', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())
  it('does not draw the screen again for polls that read the same thing', async () => {
    let draws = 0
    const Probe = () => {
      const { overdue } = useOverdueAll(true)
      draws += 1
      return <p>{overdue ? `brands: ${overdue.brands.length}` : 'none yet'}</p>
    }
    const same = { status: 200, body: { brands: [] } }
    dom.replies.push(same, same, same, same, same)
    await dom.mount(<Probe />, sessionAs('owner'))
    const afterFirst = draws
    expect(dom.text()).toBe('brands: 0')
    for (let i = 0; i < 3; i += 1) {
      act(() => {
        window.dispatchEvent(new Event('focus'))
      })
      await dom.settle()
    }
    expect(dom.calls.length).toBe(4)
    // React may look at the component once more before it sees nothing changed; three polls without the guard
    // would draw it three times, with a new value each.
    expect(draws - afterFirst).toBeLessThanOrEqual(1)
  })
})
