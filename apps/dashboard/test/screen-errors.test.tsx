// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
  async () => new Response(null, { status: 204 }),
)
const sent = () => send.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as Record<string, string>)

// The reporter remembers what it has sent for as long as the page is open, so each test loads it afresh.
beforeEach(() => {
  vi.resetModules()
  send.mockClear()
  vi.stubGlobal('fetch', send)
  window.history.replaceState(null, '', '/b/abc/order?email=a@b.com')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const reporter = () => import('../src/errors/report')

describe('a screen reporting its own error', () => {
  it('sends the name, the words, the place in the code and the page without its query', async () => {
    const { reportScreenError } = await reporter()
    reportScreenError(new TypeError('boom'))
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0]).toBe('/report-error')
    expect(send.mock.calls[0]![1]).toMatchObject({ method: 'POST', keepalive: true })
    expect(sent()[0]).toMatchObject({ name: 'TypeError', message: 'boom', path: '/b/abc/order' })
    expect(sent()[0]!.stack).toContain('screen-errors.test')
  })

  it('sends one error once, and no more than five from a page', async () => {
    const { reportScreenError } = await reporter()
    reportScreenError(new Error('same'))
    reportScreenError(new Error('same'))
    expect(send).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 10; i++) reportScreenError(new Error(`other ${i}`))
    expect(send).toHaveBeenCalledTimes(5)
  })

  it('leaves a server error to the server, which has the real words', async () => {
    const { reportScreenError } = await reporter()
    reportScreenError(
      Object.assign(new Error('An error occurred in the Server Components render'), { digest: 'd1' }),
    )
    expect(send).not.toHaveBeenCalled()
  })

  it('says nothing about a failed load that was cancelled, and never throws', async () => {
    const { reportScreenError } = await reporter()
    reportScreenError(new DOMException('The operation was aborted.', 'AbortError'))
    reportScreenError(undefined)
    expect(send).not.toHaveBeenCalled()
    send.mockRejectedValueOnce(new Error('offline'))
    expect(() => reportScreenError('plain words')).not.toThrow()
    expect(sent()[0]).toMatchObject({ name: 'Error', message: 'plain words' })
  })

  it('keeps each part within what the server accepts', async () => {
    const { reportScreenError } = await reporter()
    reportScreenError(Object.assign(new Error('m'.repeat(9000)), { stack: 's'.repeat(20000) }))
    expect(String(send.mock.calls[0]![1].body).length).toBeLessThan(6000)
  })

  it('hears errors nothing else caught', async () => {
    await import('../src/instrumentation-client')
    window.dispatchEvent(Object.assign(new Event('error'), { error: new Error('uncaught') }))
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('unhandled') }))
    expect(sent().map((r) => r.message)).toEqual(['uncaught', 'unhandled'])
  })

  it('reports from both of the pages shown after a failure', async () => {
    // The outer page brings its own <html>, which React remarks on inside a test's <div>.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const path of ['../src/app/error', '../src/app/global-error']) {
      send.mockClear()
      vi.resetModules()
      const { default: Page } = await import(/* @vite-ignore */ path)
      const host = document.createElement('div')
      const root = createRoot(host)
      await act(async () => root.render(<Page error={new Error(`shown by ${path}`)} retry={() => {}} />))
      expect(sent()).toEqual([expect.objectContaining({ message: `shown by ${path}` })])
      act(() => root.unmount())
    }
  })
})
