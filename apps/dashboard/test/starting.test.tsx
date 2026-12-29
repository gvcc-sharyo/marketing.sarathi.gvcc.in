// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Starting } from '../src/screens/order/Starting'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/order/starting',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const service = (key: string) => ({
  key,
  name: key,
  plain: 'p',
  state: 'working',
  paused: false,
  periodStart: null,
  periodEnd: null,
  monthlyFeeInrMicros: null,
})
const services = (finished: boolean, ...keys: string[]) => ({
  status: 200,
  body: { questionnaireFinished: finished, items: keys.map(service) },
})
const REPORT = '7a1b2c3d-0000-4000-8000-00000000b001'
const reports = (...list: Array<{ state: string; score: number | null }>) => ({
  status: 200,
  body: {
    reports: list.map((r) => ({
      id: REPORT,
      createdAt: '2026-12-03T05:00:00.000Z',
      siteUrl: 'https://x.example',
      state: r.state,
      score: r.score,
      scoreChange: null,
      partial: false,
    })),
  },
})
const slot = (id: string, state: string) => ({
  id,
  channel: 'instagram',
  day: '2026-12-07',
  theme: 't',
  topic: 'a',
  state,
  reason: null,
  itemId: null,
})
const plan = (...states: string[]) => ({
  status: 200,
  body: {
    autoPlan: false,
    plans: states.length
      ? [{ id: 'p', weekStart: '2026-12-07', slots: states.map((s, i) => slot(String(i), s)) }]
      : [],
  },
})

const steps = () =>
  [...dom.host.querySelectorAll('[aria-label="Where things stand"] li')].map((li) => li.textContent)
const link = (href: string) => dom.host.querySelector(`a[href="/b/${brandId}${href}"]`)

describe('where things stand, after paying', () => {
  it('shows what is done, what is happening and what comes next, from what is recorded', async () => {
    dom.replies.push(
      services(true, 'seo', 'meta'),
      reports({ state: 'ready', score: 71 }),
      plan('awaiting_approval', 'awaiting_approval', 'planned', 'stopped'),
    )
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(steps()).toEqual([
      'DoneYour questionnaireYour answers are saved as your confirmed facts.',
      'DoneA check of your websiteChecked on 3 Dec. Score 71 out of 100. Read it',
      'DonePlanning your posts3 posts planned.',
      'NowYour first posts2 waiting for your approval. Look at them',
    ])
    expect(link(`/reports/${REPORT}`)).not.toBeNull()
    expect(link('/inbox')).not.toBeNull()
  })

  it('starts with the questionnaire, and claims nothing that has not happened', async () => {
    dom.replies.push(services(false, 'meta'), reports(), plan())
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(steps()).toEqual([
      'NowYour questionnaireAnswer the questions about your business. Answer them',
      'NextA check of your websiteNot run yet.',
      'NextPlanning your postsNot planned yet.',
      'NextYour first postsThey come to you for approval before anything is published.',
    ])
    expect(link('/order/questionnaire')).not.toBeNull()
  })

  it('says a check is running, leaves out posts for a service without them, and says when posts are out', async () => {
    dom.replies.push(services(true, 'seo'), reports({ state: 'running', score: null }), plan())
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(steps()).toEqual([
      'DoneYour questionnaireYour answers are saved as your confirmed facts.',
      'NowA check of your websiteRunning now.',
    ])
  })

  it('says a check could not finish, rather than that none was run', async () => {
    dom.replies.push(services(true, 'seo'), reports({ state: 'failed', score: null }), plan())
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(steps()[1]).toBe('NextA check of your websiteThe last check could not finish.')
  })

  it('counts posts that went out', async () => {
    dom.replies.push(services(true, 'content'), reports(), plan('posted', 'approved'))
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(steps()?.at(-1)).toBe('DoneYour first posts1 posted.')
  })

  it('leaves out a step it could not read', async () => {
    dom.replies.push(services(true, 'meta'))
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(steps()).toEqual(['DoneYour questionnaireYour answers are saved as your confirmed facts.'])
  })
})
