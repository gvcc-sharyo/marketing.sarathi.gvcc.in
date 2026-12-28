import type { SpeedMeasurement } from '@mkt/shared'

// Google PageSpeed Insights (free) for the report's main page on a phone: Lighthouse's performance score and three
// of its lab numbers, and what real Chrome visitors saw when Google has enough of them. It never throws and never
// holds the report up: any trouble is a status and a plain note, and the report goes on without a speed reading.
export const PAGESPEED_API = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed'
// Google takes 20 to 60 seconds for one page, now and then longer.
export const SPEED_TIMEOUT_MS = 90_000
// Google's score moves from test to test, so a report takes the middle of three. Google hands out the same result
// again for about a minute, so the tests are further apart than that.
export const SPEED_TRIES = 3
export const SPEED_GAP_MS = 65_000
// A test is not started with less than this left to answer in.
const SPEED_MIN_TRY_MS = 30_000

const NOTE = {
  turnedAway:
    "Google's free speed check turned the request away (it limits checks made without a key). It is tried again with the next report.",
  dailyLimit: "Google's daily limit for speed checks was reached. It is tried again with the next report.",
  tooLong: "Google's speed check took too long to answer. It is tried again with the next report.",
  unreachable: "Google's speed check could not be reached. It is tried again with the next report.",
  unreadable: "Google's speed check gave an answer that could not be read.",
  couldNotOpen: "Google's speed check could not open the page to measure it.",
  refused: (status: number) => `Google's speed check could not measure this page (error ${status}).`,
} as const

const notMeasured = (status: 'not_set_up' | 'unavailable', note: string): SpeedMeasurement => ({
  mobile: null,
  status,
  lcpMs: null,
  cls: null,
  tbtMs: null,
  field: null,
  note,
})

export interface SpeedOptions {
  // Aborted when the report ends early (a cancel, a hold, a site that could not be read).
  signal?: AbortSignal
  timeoutMs?: number
}

// `apiKey` is optional: without one the request is sent once without a key, and Google's refusal (429 or 403) is
// 'not_set_up'. The key travels in the x-goog-api-key header, never in the address, so it is in no stored or logged
// URL.
export async function fetchSpeed(
  pageUrl: string,
  apiKey: string | undefined,
  fetcher: typeof fetch,
  options: SpeedOptions = {},
): Promise<SpeedMeasurement> {
  const query = new URLSearchParams({ url: pageUrl, strategy: 'mobile', category: 'performance' })
  const timeout = AbortSignal.timeout(options.timeoutMs ?? SPEED_TIMEOUT_MS)
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  let body: unknown
  try {
    const response = await fetcher(`${PAGESPEED_API}?${query}`, {
      headers: apiKey ? { 'x-goog-api-key': apiKey } : {},
      signal,
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (!apiKey && (response.status === 429 || response.status === 403))
        return notMeasured('not_set_up', NOTE.turnedAway)
      return notMeasured(
        'unavailable',
        response.status === 429 ? NOTE.dailyLimit : NOTE.refused(response.status),
      )
    }
    body = await response.json()
  } catch (error) {
    if (timeout.aborted) return notMeasured('unavailable', NOTE.tooLong)
    return notMeasured('unavailable', error instanceof SyntaxError ? NOTE.unreadable : NOTE.unreachable)
  }
  return readSpeed(body)
}

export interface MiddleOptions extends SpeedOptions {
  gapMs?: number
  // No test may run past this time (ms since 1970).
  stopBy?: number
}

// Waits, or returns at once when the report ends.
const pause = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done)
  })

// The middle reading of up to SPEED_TRIES tests, whole, so its numbers belong together. The first test that gives no
// score ends the testing: whatever refused it will most likely refuse again. With two readings the better one is
// taken, so that one low test never raises a finding by itself.
export async function fetchSpeedMiddle(
  pageUrl: string,
  apiKey: string | undefined,
  fetcher: typeof fetch,
  options: MiddleOptions = {},
): Promise<SpeedMeasurement> {
  const gapMs = options.gapMs ?? SPEED_GAP_MS
  const stopBy = options.stopBy ?? Number.POSITIVE_INFINITY
  const limit = options.timeoutMs ?? SPEED_TIMEOUT_MS
  const test = (timeoutMs: number) =>
    fetchSpeed(pageUrl, apiKey, fetcher, { ...(options.signal ? { signal: options.signal } : {}), timeoutMs })
  const first = await test(limit)
  if (first.mobile === null) return first
  const readings = [first]
  while (readings.length < SPEED_TRIES && Date.now() + gapMs + SPEED_MIN_TRY_MS <= stopBy) {
    await pause(gapMs, options.signal)
    if (options.signal?.aborted) break
    const next = await test(Math.min(limit, stopBy - Date.now()))
    if (next.mobile === null) break
    readings.push(next)
  }
  readings.sort((a, b) => a.mobile! - b.mobile!)
  return readings[Math.floor(readings.length / 2)]!
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null

// A number Google measured, or null when it is missing or outside what the stored report accepts.
function measured(audits: Json | null, id: string, max: number, digits: number): number | null {
  const value = obj(audits?.[id])?.['numericValue']
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) return null
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

const CATEGORY = { FAST: 'fast', AVERAGE: 'average', SLOW: 'slow' } as const
const category = (v: unknown): 'fast' | 'average' | 'slow' | null =>
  typeof v === 'string' && v in CATEGORY ? CATEGORY[v as keyof typeof CATEGORY] : null

// Real-visitor data. Google gives the page's own when it has enough, else the whole site's (origin_fallback), and
// for a small site usually neither: then null.
function fieldOf(page: Json | null, origin: Json | null): SpeedMeasurement['field'] {
  const pick = (experience: Json | null, wholeSite: boolean) => {
    const metrics = obj(experience?.['metrics'])
    if (!experience || !metrics || Object.keys(metrics).length === 0) return null
    const of = (key: string) => category(obj(metrics[key])?.['category'])
    const field = {
      overall: category(experience['overall_category']),
      lcp: of('LARGEST_CONTENTFUL_PAINT_MS'),
      inp: of('INTERACTION_TO_NEXT_PAINT'),
      cls: of('CUMULATIVE_LAYOUT_SHIFT_SCORE'),
      wholeSite,
    }
    return field.overall === null && field.lcp === null && field.inp === null && field.cls === null
      ? null
      : field
  }
  return pick(page, page?.['origin_fallback'] === true) ?? pick(origin, true)
}

export function readSpeed(body: unknown): SpeedMeasurement {
  const root = obj(body)
  const lighthouse = obj(root?.['lighthouseResult'])
  if (!lighthouse) return notMeasured('unavailable', NOTE.unreadable)
  if (obj(lighthouse['runtimeError'])?.['code']) return notMeasured('unavailable', NOTE.couldNotOpen)
  const score = obj(obj(lighthouse['categories'])?.['performance'])?.['score']
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1)
    return notMeasured('unavailable', NOTE.unreadable)
  const audits = obj(lighthouse['audits'])
  return {
    mobile: Math.round(score * 100),
    status: 'ok',
    lcpMs: measured(audits, 'largest-contentful-paint', 600_000, 0),
    cls: measured(audits, 'cumulative-layout-shift', 100, 3),
    tbtMs: measured(audits, 'total-blocking-time', 600_000, 0),
    field: fieldOf(obj(root?.['loadingExperience']), obj(root?.['originLoadingExperience'])),
    note: null,
  }
}
