// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepIfSame } from '../src/api/same-data'
import { Frame } from '../src/frame/Frame'
import { useOverdueAll } from '../src/frame/OverdueWatcher'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/home',
}))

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
    expect(dom.calls.every((c) => c.background)).toBe(true)
    // React may look at the component once more before it sees nothing changed; three polls without the guard
    // would draw it three times, with a new value each.
    expect(draws - afterFirst).toBeLessThanOrEqual(1)
  })
})

describe('the checks a screen makes on its own', () => {
  const dom = new Dom()
  beforeEach(() => {
    dom.start()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    dom.stop()
  })

  it('are marked as background reads, so that they do not keep a person signed in', async () => {
    const status = {
      status: 200,
      body: {
        killSwitch: { active: false, scopes: [] },
        shadowMode: false,
        canApprove: true,
        canStop: true,
      },
    }
    const brand = {
      status: 200,
      body: {
        id: brandId,
        name: 'Aztek',
        slug: 'aztek',
        status: 'active',
        shadowMode: false,
        kind: 'customer',
        selfServe: false,
        role: 'x',
      },
    }
    dom.replies.push(brand, status, { status: 200, body: { brands: [] } })
    await dom.mount(
      <Frame brandId={brandId}>
        <p>page</p>
      </Frame>,
      sessionAs('owner'),
    )
    // Opening the page is the person's own doing.
    expect(dom.calls.some((c) => c.background)).toBe(false)
    dom.calls.length = 0
    dom.replies.push(status)
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    await dom.settle()
    expect(dom.calls.map((c) => [c.url, c.background])).toEqual([[`/api/v1/brands/${brandId}/status`, true]])
  })
})
