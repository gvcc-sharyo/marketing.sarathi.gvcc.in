// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerQuestionnaire, SAVE_MS } from '../src/screens/order/CustomerQuestionnaire'
import { Dom, brandId, sessionAs } from './dom-support'

const pushed: string[] = []
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (to: string) => pushed.push(to), replace: () => {} }),
  usePathname: () => '/b/x/order/questionnaire',
}))

const base = `/api/v1/brands/${brandId}/questionnaire`
const q = (id: string, key: string, text: string, over: Record<string, unknown> = {}) => ({
  id,
  key,
  text,
  why: `because ${key}`,
  options: [],
  long: false,
  needed: false,
  suggestedAnswer: null,
  answer: null as string | null,
  ...over,
})
const reply = (over: Record<string, unknown> = {}) => ({
  parts: [
    {
      id: 1,
      kind: 'questions',
      title: 'Business',
      blurb: 'Used by every service you bought',
      needed: true,
      done: false,
      answered: 0,
      questions: [
        q('q1', 'business_name', 'What is your business called?', {
          needed: true,
          suggestedAnswer: 'Greenleaf Organics',
        }),
        q('q2', 'what_they_sell', 'What do you sell, in a sentence or two?', { needed: true, long: true }),
      ],
    },
    {
      id: 2,
      kind: 'questions',
      title: 'Who to reach',
      blurb: 'Used by every service you bought',
      needed: true,
      done: false,
      answered: 0,
      questions: [
        q('q3', 'goals', 'What should a visitor do first?', { options: ['Order online', 'Call us'] }),
        q('q4', 'places_served', 'Which places do you serve?', { needed: true }),
      ],
    },
  ],
  answered: 0,
  total: 4,
  canStart: false,
  finished: false,
  savedAt: null,
  siteUrl: 'https://greenleaf.example',
  paid: { totalInrMicros: '15340000000', labels: ['Instagram and Facebook (Meta)', 'SEO'] },
  ...over,
})
const dom = new Dom()
beforeEach(() => {
  pushed.length = 0
  dom.start()
})
afterEach(() => {
  vi.useRealTimers()
  dom.stop()
})
const tick = async (ms: number) => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
}
const open = async (body: unknown) => {
  dom.replies.push({ status: 200, body })
  await dom.mount(<CustomerQuestionnaire brandId={brandId} />, sessionAs('brand_admin'))
}

describe('the customer questionnaire screen', () => {
  it('shows the first part with its questions, the suggestion beside the answer, and Start my agents locked', async () => {
    await open(reply())
    expect(dom.host.querySelector('h1')?.textContent).toBe('Tell us about your business')
    expect(dom.text()).toContain('1 Business')
    expect(dom.text()).toContain('What is your business called?')
    expect(dom.text()).toContain('Suggested')
    expect(dom.text()).toContain('Not answered yet.')
    expect(dom.button('Start my agents').disabled).toBe(true)
    expect(dom.text()).toContain('0 of 2 needed parts done')
    // The progress bar says how far the questionnaire is.
    expect(dom.host.querySelector('ol.steps')?.textContent).toContain('0 of 2 parts')
    // It also says what was paid, and which services the parts are shown for.
    expect(dom.host.querySelector('ol.steps')?.textContent).toContain('Paid ₹15,340')
    expect(dom.text()).toContain(
      'Parts shown because of what you bought: Instagram and Facebook (Meta), SEO.',
    )
  })

  it('uses a suggestion only when the person asks, and saves an answer once after they stop typing', async () => {
    await open(reply())
    vi.useFakeTimers()
    dom.replies.push({ status: 200, body: { answered: true } })
    await tick(0)
    act(() => dom.button('Use “Greenleaf Organics”').click())
    expect(dom.writes()).toEqual([])
    dom.type('q-q2', 'Organic ')
    await tick(300)
    dom.type('q-q2', 'Organic produce')
    await tick(SAVE_MS - 300)
    // The suggestion's own save has gone out; the second answer is still waiting for the typing to stop.
    expect(dom.writes().map((w) => w.url)).toEqual([`${base}/answers/q1`])
    dom.replies.push({ status: 200, body: { answered: true } })
    await tick(300)
    expect(dom.writes().map((w) => [w.url, w.body])).toEqual([
      [`${base}/answers/q1`, { value: 'Greenleaf Organics' }],
      [`${base}/answers/q2`, { value: 'Organic produce' }],
    ])
    expect(dom.text()).toContain('Saved')
  })

  it('moves between parts, and a choice saves as that choice', async () => {
    await open(reply())
    vi.useFakeTimers()
    act(() => dom.button('Next: Who to reach').click())
    expect(dom.text()).toContain('What should a visitor do first?')
    dom.replies.push({ status: 200, body: { answered: true } })
    act(() => dom.button('Call us').click())
    await tick(SAVE_MS)
    expect(dom.writes()).toEqual([{ url: `${base}/answers/q3`, method: 'PUT', body: { value: 'Call us' } }])
  })

  it('unlocks Start my agents when every needed question is answered, saves what is waiting, then starts', async () => {
    const answered = reply()
    for (const part of answered.parts)
      for (const question of part.questions) if (question.needed) question.answer = `${question.key} done`
    answered.canStart = true
    await open(answered)
    const start = dom.button('Start my agents')
    expect(start.disabled).toBe(false)
    dom.replies.push({ status: 200, body: { answered: 3, blank: 1 } })
    await dom.click('Start my agents')
    const last = dom.writes().at(-1)
    expect(last).toMatchObject({ url: `${base}/finish`, method: 'POST' })
    expect(pushed).toEqual([`/b/${brandId}/order/starting`])
  })

  it('says why in plain words when the agents cannot start, and stays on the page', async () => {
    const answered = reply()
    for (const part of answered.parts)
      for (const question of part.questions) if (question.needed) question.answer = 'x'
    await open(answered)
    dom.replies.push({ status: 409, body: { error: { code: 'needed_parts', message: 'x' } } })
    await dom.click('Start my agents')
    expect(dom.host.querySelector('[role=alert]')?.textContent).toBe(
      'Answer the questions marked needed and choose your accounts first.',
    )
    expect(pushed).toEqual([])
  })

  it('is read-only once finished and points to what is being set up', async () => {
    await open(reply({ finished: true }))
    expect(dom.text()).toContain('You finished the questionnaire')
    expect(dom.button('Start my agents').disabled).toBe(true)
    // No one checks the answers first: they are the confirmed facts the writing rests on.
    expect(dom.text()).not.toContain('platform team')
    expect(dom.text()).not.toContain('check them')
    expect(dom.text()).toContain(
      'Your answers are saved as your confirmed facts, and everything the agents write rests on them.',
    )
    expect(dom.host.querySelector(`a[href="/b/${brandId}/ideas"]`)?.textContent).toBe(
      'Ask for ideas and pictures',
    )
    expect(dom.host.querySelector(`a[href="/b/${brandId}"]`)?.textContent).toBe('Go to Home')
    expect((dom.field('q-q2') as HTMLTextAreaElement).readOnly).toBe(true)
  })

  it('tells the visitor to finish paying when the questionnaire is not open yet', async () => {
    dom.replies.push({ status: 409, body: { error: { code: 'payment_needed', message: 'x' } } })
    await dom.mount(<CustomerQuestionnaire brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('The questionnaire opens once your payment is confirmed.')
    expect(dom.text()).toContain('Back to your order')
  })

  describe('part 6, connect accounts', () => {
    const accountsPart = (over: Record<string, unknown> = {}) => ({
      id: 6,
      kind: 'accounts',
      title: 'Connect accounts',
      blurb: 'Where your posts and ads go',
      needed: true,
      done: false,
      answered: 0,
      questions: [],
      ...over,
    })
    const withAccounts = (over: Record<string, unknown> = {}) => {
      const r = reply()
      return { ...r, parts: [...r.parts, accountsPart(over)] }
    }
    const platforms = (mode: 'gvcc' | null) => ({
      platforms: [
        {
          platform: 'meta',
          organic: true,
          paid: true,
          adCapInr: 20000,
          link: mode
            ? { mode, handle: null, url: null, adAccount: null, addedAt: '2026-12-17T10:00:00Z' }
            : null,
        },
      ],
    })

    it('is a needed part: listed beside the others, with the note naming it', async () => {
      await open(withAccounts())
      expect(dom.button('6 Connect accounts')).toBeTruthy()
      expect(dom.text()).toContain('Parts 1, 2 and 6 are needed before the agents start.')
      expect(dom.text()).toContain('0 of 3 needed parts done')
    })

    it('lets the customer pick GVCC’s account inside the questionnaire, and then counts the part as done', async () => {
      await open(withAccounts())
      dom.replies.push({ status: 200, body: platforms(null) })
      await dom.click('6 Connect accounts')
      expect(dom.text()).toContain('Instagram and Facebook (Meta)')
      expect(dom.text()).toContain('Not chosen')
      dom.replies.push({ status: 200, body: { platform: 'meta' } })
      dom.replies.push({ status: 200, body: platforms('gvcc') })
      dom.replies.push({ status: 200, body: withAccounts({ done: true, answered: 1 }) })
      await dom.click('Use GVCC’s account')
      expect(dom.writes()).toEqual([
        { url: `/api/v1/brands/${brandId}/accounts/meta`, method: 'PUT', body: { mode: 'gvcc' } },
      ])
      expect(dom.text()).toContain('We use GVCC’s Meta account for you')
      expect(dom.button('6 Connect accounts ✓')).toBeTruthy()
      expect(dom.text()).toContain('1 of 3 needed parts done')
    })

    it('keeps Start my agents locked while the accounts are not chosen, even when every question is answered', async () => {
      const r = withAccounts()
      for (const part of r.parts)
        for (const question of part.questions) if (question.needed) question.answer = `${question.key} done`
      await open(r)
      expect(dom.button('Start my agents').disabled).toBe(true)
    })
  })
})
