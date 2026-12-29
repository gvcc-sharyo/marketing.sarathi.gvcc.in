// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FrameContext } from '../src/frame/frame-context'
import { SearchReportsScreen } from '../src/screens/SearchReports'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/reports',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const screen = (
  <FrameContext value={{ refreshStatus: async () => {}, brand: { name: 'Greenleaf', selfServe: true } }}>
    <SearchReportsScreen brandId={brandId} />
  </FrameContext>
)
const T = '2026-12-16T10:03:00.000Z'
const ID = '00000000-0000-4000-8000-0000000000a1'
const reports = { status: 200, body: { reports: [] } }
const batch = (over: Record<string, unknown> = {}) => ({
  id: ID,
  month: '2026-12',
  state: 'ready',
  failure: null,
  createdAt: T,
  finishedAt: T,
  items: [
    {
      itemId: ID,
      versionId: ID,
      shape: 'faq',
      title: 'Questions about Greenleaf',
      why: 'In 0 of 3 answers your business was named.',
      state: 'awaiting_approval',
    },
    {
      itemId: ID.replace('a1', 'a2'),
      versionId: null,
      shape: 'steps',
      title: 'How to order',
      why: null,
      state: 'approved',
    },
  ],
  tasks: [{ kind: 'directory', title: 'List the shop on practo.com', reason: 'Answers cited practo.com.' }],
  needs: [{ question: 'How long does delivery take?', why: 'It would let us write the steps.' }],
  droppedCount: 2,
  ...over,
})
const answers = (body: unknown) => ({ status: 200, body })

describe('Answers we wrote for AI search, on the reports screen', () => {
  it('shows the items, where each stands, the things to do by hand and the facts we still need', async () => {
    dom.replies.push(reports, answers({ available: true, service: 'working', batch: batch() }))
    await dom.mount(screen, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Answers we wrote for AI search')
    expect(text).toContain('Questions about Greenleaf')
    expect(text).toContain('Questions and answers')
    expect(text).toContain('Waiting for your approval')
    expect(text).toContain('Approved: ready to use')
    expect(text).toContain('We set aside 2 answers we wrote because they did not pass our checks.')
    expect(text).toContain('Things you can do to be named on other sites')
    expect(text).toContain('List the shop on practo.com')
    expect(text).toContain('We do not do them for you, and nothing is sent anywhere.')
    expect(text).toContain('How long does delivery take?')
    expect(text).toContain('We post nothing for you and change nothing on any website.')
    const links = [...dom.host.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toContain(`/b/${brandId}/inbox/${ID}`)
    expect(links).toContain(`/b/${brandId}/order/questionnaire`)
  })

  it('speaks plainly: no jargon, no promise of a result', async () => {
    dom.replies.push(reports, answers({ available: true, service: 'working', batch: batch() }))
    await dom.mount(screen, sessionAs('brand_admin'))
    const text = dom.text()
    for (const word of ['AEO', 'GEO', 'schema', 'llms', 'citation', 'LLM', 'ranking', 'guarantee'])
      expect(text, word).not.toContain(word)
  })

  it('says when the answers are being written, and when the month could not be written', async () => {
    dom.replies.push(
      reports,
      answers({
        available: true,
        service: 'working',
        batch: batch({ state: 'working', items: [], tasks: [], needs: [], droppedCount: 0 }),
      }),
    )
    await dom.mount(screen, sessionAs('brand_admin'))
    expect(dom.text()).toContain('We are writing this month’s answers now.')
    dom.stop()
    dom.start()
    dom.replies.push(
      reports,
      answers({
        available: true,
        service: 'working',
        batch: batch({
          state: 'failed',
          failure: 'internal detail',
          items: [],
          tasks: [],
          needs: [],
          droppedCount: 0,
        }),
      }),
    )
    await dom.mount(screen, sessionAs('brand_admin'))
    expect(dom.text()).toContain('We could not write this month’s answers. We will try again.')
    expect(dom.text()).not.toContain('internal detail')
  })

  it('says none are written yet when the service is on but nothing has been made', async () => {
    dom.replies.push(reports, answers({ available: true, service: 'setting_up', batch: null }))
    await dom.mount(screen, sessionAs('brand_admin'))
    expect(dom.text()).toContain('No answers yet.')
  })

  it('is not shown to a business that did not buy it, or when it cannot be read; the reports still show', async () => {
    dom.replies.push(reports, answers({ available: false, service: null, batch: null }))
    await dom.mount(screen, sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('Answers we wrote for AI search')
    expect(dom.text()).toContain('Your website report appears here')
    dom.stop()
    dom.start()
    dom.replies.push(reports, { status: 500, body: { error: { code: 'failure', message: 'x' } } })
    await dom.mount(screen, sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('Answers we wrote for AI search')
    expect(dom.text()).toContain('Your website report appears here')
  })

  it('reads only, so nothing is written when it is shown', async () => {
    dom.replies.push(reports, answers({ available: true, service: 'working', batch: batch() }))
    await dom.mount(screen, sessionAs('viewer'))
    expect(dom.writes()).toEqual([])
    expect(dom.calls.map((c) => c.url)).toContainEqual(expect.stringContaining('/answers'))
  })
})
