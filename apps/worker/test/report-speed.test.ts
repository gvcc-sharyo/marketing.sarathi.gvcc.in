import { speedMeasurementSchema } from '@mkt/shared'
import { describe, expect, it } from 'vitest'
import { fetchSpeed, fetchSpeedMiddle, PAGESPEED_API, readSpeed } from '../src/report/speed.ts'

// No call ever leaves the test: every fetch is a stand-in that records what it was asked.
const PAGE = 'https://www.example.com/'

const lighthouse = (score: number, audits: Record<string, number> = {}) => ({
  categories: { performance: { score } },
  audits: Object.fromEntries(Object.entries(audits).map(([id, v]) => [id, { numericValue: v }])),
})
const LAB = {
  'largest-contentful-paint': 5234.6,
  'cumulative-layout-shift': 0.31234,
  'total-blocking-time': 845.2,
}

function stub(reply: () => Response | Promise<Response>) {
  const calls: { url: string; headers: Record<string, string>; signal: AbortSignal | null }[] = []
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      signal: init?.signal ?? null,
    })
    return reply()
  }) as typeof fetch
  return { fetcher, calls }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('fetchSpeed', () => {
  it('reads the score, the three lab numbers and the real-visitor categories', async () => {
    const { fetcher, calls } = stub(() =>
      json({
        lighthouseResult: lighthouse(0.424, LAB),
        loadingExperience: {
          overall_category: 'SLOW',
          metrics: {
            LARGEST_CONTENTFUL_PAINT_MS: { percentile: 4100, category: 'SLOW' },
            INTERACTION_TO_NEXT_PAINT: { percentile: 180, category: 'FAST' },
            CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 12, category: 'AVERAGE' },
          },
        },
      }),
    )
    const speed = await fetchSpeed(PAGE, 'secret-key', fetcher)
    expect(speed).toEqual({
      mobile: 42,
      status: 'ok',
      lcpMs: 5235,
      cls: 0.312,
      tbtMs: 845,
      field: { overall: 'slow', lcp: 'slow', inp: 'fast', cls: 'average', wholeSite: false },
      note: null,
    })
    expect(speedMeasurementSchema.safeParse(speed).success).toBe(true)
    // One call, for the page on a phone and performance only, with the key in the header and never in the address.
    expect(calls).toHaveLength(1)
    const url = new URL(calls[0]!.url)
    expect(`${url.origin}${url.pathname}`).toBe(PAGESPEED_API)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      url: PAGE,
      strategy: 'mobile',
      category: 'performance',
    })
    expect(calls[0]!.url).not.toContain('secret-key')
    expect(calls[0]!.headers).toEqual({ 'x-goog-api-key': 'secret-key' })
    expect(calls[0]!.signal).not.toBeNull()
  })

  it('has no real-visitor data for a small site, and uses the whole site’s when that is all Google has', async () => {
    const none = stub(() =>
      json({ lighthouseResult: lighthouse(0.95, LAB), loadingExperience: { id: PAGE } }),
    )
    expect(await fetchSpeed(PAGE, 'k', none.fetcher)).toMatchObject({ mobile: 95, status: 'ok', field: null })
    const bare = stub(() => json({ lighthouseResult: lighthouse(0.95) }))
    expect(await fetchSpeed(PAGE, 'k', bare.fetcher)).toMatchObject({
      mobile: 95,
      lcpMs: null,
      cls: null,
      tbtMs: null,
      field: null,
    })
    const fallback = stub(() =>
      json({
        lighthouseResult: lighthouse(0.7),
        loadingExperience: {
          origin_fallback: true,
          overall_category: 'AVERAGE',
          metrics: { LARGEST_CONTENTFUL_PAINT_MS: { category: 'AVERAGE' } },
        },
      }),
    )
    expect((await fetchSpeed(PAGE, 'k', fallback.fetcher)).field).toEqual({
      overall: 'average',
      lcp: 'average',
      inp: null,
      cls: null,
      wholeSite: true,
    })
    const originOnly = stub(() =>
      json({
        lighthouseResult: lighthouse(0.7),
        loadingExperience: { metrics: {} },
        originLoadingExperience: {
          overall_category: 'FAST',
          metrics: { INTERACTION_TO_NEXT_PAINT: { category: 'FAST' } },
        },
      }),
    )
    expect((await fetchSpeed(PAGE, 'k', originOnly.fetcher)).field).toMatchObject({
      overall: 'fast',
      wholeSite: true,
    })
  })

  it('without a key tries once with no key, and a 429 or 403 is not set up, with a plain note', async () => {
    for (const status of [429, 403]) {
      const { fetcher, calls } = stub(() => json({ error: { code: status } }, status))
      const speed = await fetchSpeed(PAGE, undefined, fetcher)
      expect(speed).toMatchObject({ mobile: null, status: 'not_set_up', lcpMs: null, field: null })
      expect(speed.note).toMatch(/turned the request away/)
      expect(calls).toHaveLength(1)
      expect(calls[0]!.headers).toEqual({})
      expect(speedMeasurementSchema.safeParse(speed).success).toBe(true)
    }
  })

  it('with a key, a 429 is the daily limit and a 403 or 500 is unavailable', async () => {
    expect(await fetchSpeed(PAGE, 'k', stub(() => json({}, 429)).fetcher)).toMatchObject({
      status: 'unavailable',
      note: expect.stringMatching(/daily limit/),
    })
    for (const status of [403, 500]) {
      const speed = await fetchSpeed(PAGE, 'secret-key', stub(() => json({}, status)).fetcher)
      expect(speed).toMatchObject({ mobile: null, status: 'unavailable' })
      expect(speed.note).toContain(`error ${status}`)
      expect(speed.note).not.toContain('secret-key')
    }
    // Without a key, any other refusal is unavailable too.
    expect(await fetchSpeed(PAGE, undefined, stub(() => json({}, 500)).fetcher)).toMatchObject({
      status: 'unavailable',
    })
  })

  it('gives up after its own time limit and says Google took too long', async () => {
    const fetcher = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })) as typeof fetch
    const started = Date.now()
    const speed = await fetchSpeed(PAGE, 'k', fetcher, { timeoutMs: 50 })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(speed).toMatchObject({
      mobile: null,
      status: 'unavailable',
      note: expect.stringMatching(/too long/),
    })
  })

  it('stops when the report ends first', async () => {
    const stop = new AbortController()
    const fetcher = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })) as typeof fetch
    const pending = fetchSpeed(PAGE, 'k', fetcher, { signal: stop.signal })
    stop.abort()
    expect(await pending).toMatchObject({ mobile: null, status: 'unavailable' })
  })

  it('a network error, an answer that is not JSON and one of the wrong shape are unavailable, never thrown', async () => {
    const down = (async () => Promise.reject(new TypeError('fetch failed'))) as typeof fetch
    expect(await fetchSpeed(PAGE, 'k', down)).toMatchObject({
      status: 'unavailable',
      note: expect.stringMatching(/could not be reached/),
    })
    expect(await fetchSpeed(PAGE, 'k', stub(() => new Response('<html>')).fetcher)).toMatchObject({
      status: 'unavailable',
      note: expect.stringMatching(/could not be read/),
    })
    for (const body of [
      {},
      [],
      null,
      { lighthouseResult: { categories: { performance: { score: 'fast' } } } },
      { lighthouseResult: { categories: { performance: { score: 1.5 } } } },
      { lighthouseResult: { categories: {} } },
    ]) {
      const speed = await fetchSpeed(PAGE, 'k', stub(() => json(body)).fetcher)
      expect(speed).toMatchObject({ mobile: null, status: 'unavailable' })
      expect(speedMeasurementSchema.safeParse(speed).success).toBe(true)
    }
  })
})

describe('fetchSpeedMiddle', () => {
  // A new reply for each try, with the next score; the last one repeats.
  const scores = (...list: (number | 'fail')[]) => {
    const at: number[] = []
    const served = stub(() => {
      at.push(Date.now())
      const next = list[Math.min(at.length, list.length) - 1]!
      return next === 'fail' ? json({}, 500) : json({ lighthouseResult: lighthouse(next / 100, LAB) })
    })
    return { ...served, at }
  }

  it('tests three times, a gap apart, and reports the middle score', async () => {
    const s = scores(82, 98, 94)
    const speed = await fetchSpeedMiddle(PAGE, 'k', s.fetcher, { gapMs: 40 })
    expect(speed).toMatchObject({ mobile: 94, status: 'ok' })
    expect(s.calls).toHaveLength(3)
    expect(s.at[1]! - s.at[0]!).toBeGreaterThanOrEqual(35)
    expect(s.at[2]! - s.at[1]!).toBeGreaterThanOrEqual(35)
  })

  it('does not try again when the first try is refused', async () => {
    const s = scores('fail', 90)
    const speed = await fetchSpeedMiddle(PAGE, 'k', s.fetcher, { gapMs: 0 })
    expect(speed).toMatchObject({ mobile: null, status: 'unavailable' })
    expect(s.calls).toHaveLength(1)
  })

  it('stops at a later failure and keeps the better of two readings', async () => {
    const s = scores(84, 93, 'fail')
    expect((await fetchSpeedMiddle(PAGE, 'k', s.fetcher, { gapMs: 0 })).mobile).toBe(93)
    const one = scores(84, 'fail')
    expect((await fetchSpeedMiddle(PAGE, 'k', one.fetcher, { gapMs: 0 })).mobile).toBe(84)
    expect(one.calls).toHaveLength(2)
  })

  it('does not start a try there is no time left for', async () => {
    const s = scores(82, 98, 94)
    const speed = await fetchSpeedMiddle(PAGE, 'k', s.fetcher, { gapMs: 0, stopBy: Date.now() + 1_000 })
    expect(speed.mobile).toBe(82)
    expect(s.calls).toHaveLength(1)
  })

  it('stops waiting when the report ends', async () => {
    const s = scores(82, 98, 94)
    const stop = new AbortController()
    const pending = fetchSpeedMiddle(PAGE, 'k', s.fetcher, { gapMs: 60_000, signal: stop.signal })
    setTimeout(() => stop.abort(), 20)
    expect((await pending).mobile).toBe(82)
    expect(s.calls).toHaveLength(1)
  })
})

describe('readSpeed', () => {
  it('says Google could not open the page when Lighthouse reports a runtime error', () => {
    expect(
      readSpeed({
        lighthouseResult: { ...lighthouse(0), runtimeError: { code: 'FAILED_DOCUMENT_REQUEST' } },
      }),
    ).toMatchObject({ mobile: null, status: 'unavailable', note: expect.stringMatching(/could not open/) })
  })

  it('drops a lab number that is missing, negative, not finite or past what the report stores', () => {
    const speed = readSpeed({
      lighthouseResult: lighthouse(0.5, {
        'largest-contentful-paint': -1,
        'cumulative-layout-shift': 1000,
        'total-blocking-time': 9_000_000,
      }),
    })
    expect(speed).toMatchObject({ mobile: 50, lcpMs: null, cls: null, tbtMs: null })
    expect(speedMeasurementSchema.safeParse(speed).success).toBe(true)
  })

  it('ignores a category word it does not know', () => {
    const speed = readSpeed({
      lighthouseResult: lighthouse(0.5),
      loadingExperience: {
        overall_category: 'NONE',
        metrics: { LARGEST_CONTENTFUL_PAINT_MS: { category: 'X' } },
      },
    })
    expect(speed.field).toBeNull()
  })
})
