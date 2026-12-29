// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AllBrandsScreen } from '../src/screens/AllBrands'
import { CheckWebsiteScreen } from '../src/screens/CheckWebsite'
import { SearchReportScreen } from '../src/screens/SearchReport'
import { SearchReportsScreen } from '../src/screens/SearchReports'
import { menuFor } from '../src/frame/SideMenu'
import {
  HEALTH_BANDS,
  POLL_MS,
  healthWord,
  shortTitle,
  summaryWithoutRepeats,
} from '../src/screens/report-words'
import { Dom, brandId, sessionAs } from './dom-support'

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: () => {} }),
  usePathname: () => '/b/x/reports',
}))

const RID = '7a1b2c3d-0000-4000-8000-0000000000a1'
const NEW_ID = '7a1b2c3d-0000-4000-8000-0000000000a2'
const T = '2026-12-16T10:03:00.000Z'

const finding = (id: string, severity: 'high' | 'medium' | 'low', title: string) => ({
  id,
  severity,
  title,
  evidence: { urls: [`https://example.com/${id}`], value: null },
})
const probe = (question: string, over: Record<string, unknown> = {}) => ({
  question,
  answer: 'A plain answer.',
  sources: ['https://other.example/a'],
  named: false,
  namedSentence: null,
  cited: false,
  otherDomains: ['other.example'],
  competitorsNamed: [],
  notMeasured: false,
  ...over,
})
const report = (over: Record<string, unknown> = {}) => ({
  id: RID,
  state: 'ready',
  siteUrl: 'https://example.com',
  businessName: 'Example',
  otherNames: [],
  place: null,
  competitors: [],
  rerunOf: null,
  progress: null,
  measurements: { measuredAt: T, host: 'example.com', pagesRead: 23 },
  findings: [
    finding('low_one', 'low', 'Some images have no description.'),
    finding('high_one', 'high', 'Your home page has no title.'),
    finding('med_one', 'medium', 'Your site has no sitemap.'),
    finding('high_two', 'high', 'robots.txt blocks AI crawlers.'),
    finding('low_two', 'low', 'No llms.txt file.'),
  ],
  questions: ['Which film is best?', 'Who installs film in Pune?'],
  probes: [
    probe('Which film is best?', { named: true, namedSentence: 'Example is a good choice.' }),
    probe('Who installs film in Pune?', { notMeasured: true, answer: '' }),
  ],
  summary: {
    summary: 'We read the site and asked an AI assistant.',
    findings: [{ id: 'high_one', meaning: 'Search engines show the title.', action: 'Add a short title.' }],
  },
  score: 62,
  scoreChange: 4,
  comparison: null,
  source: 'owner',
  partial: false,
  partialReasons: [],
  failure: null,
  createdAt: T,
  finishedAt: T,
  ...over,
})

let dom: Dom
// The two headline cards: site health, and how many Claude answers name the business.
const card = (stat: 'health' | 'ai') => dom.host.querySelector(`[data-stat="${stat}"]`)?.textContent ?? ''
const ownerPanel = () => dom.host.querySelector<HTMLDetailsElement>('details.rep-owner')
const removeButtons = () =>
  [...dom.host.querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
    (b.getAttribute('aria-label') ?? '').startsWith('Remove: '),
  )
const removeQuestion = async (index: number) => {
  const target = removeButtons()[index]
  if (!target) throw new Error(`no remove button ${index}`)
  act(() => target.click())
  await dom.settle()
}
beforeEach(() => {
  push.mockClear()
  dom = new Dom()
  dom.start()
})
afterEach(() => {
  dom.stop()
  vi.useRealTimers()
})

describe('Check a website', () => {
  it('shows the address error beside the field and posts nothing', async () => {
    await dom.mount(<CheckWebsiteScreen />, sessionAs('owner'))
    dom.type('in-site', 'example.com')
    dom.type('in-name', 'Example')
    await dom.submit('Check this website')
    expect(dom.host.querySelector('#in-site-error')?.textContent).toBe(
      'That address does not start with https:// or http://',
    )
    expect(dom.calls).toHaveLength(0)
  })

  it('adds the prospect, starts the report and goes to it', async () => {
    await dom.mount(<CheckWebsiteScreen />, sessionAs('owner'))
    dom.type('in-site', 'https://example.com')
    dom.type('in-name', 'Example')
    dom.type('in-others', 'Example Traders, Ex Co')
    dom.type('in-place', 'Pune')
    dom.type('in-comp-0', 'Rival.IN')
    dom.type('in-comp-1', 'https://www.juvilit.com/')
    dom.type('in-comp-2', 'HTTP://WWW.Dyrect.co:8080/a?x=1')
    dom.replies.push({ status: 201, body: { brandId } }, { status: 201, body: { reportId: RID } })
    await dom.submit('Check this website')
    expect(dom.writes()[0]).toMatchObject({
      url: '/api/v1/prospects',
      body: { siteUrl: 'https://example.com', businessName: 'Example' },
    })
    expect(dom.writes()[1]).toMatchObject({
      url: `/api/v1/brands/${brandId}/reports`,
      body: {
        siteUrl: 'https://example.com',
        businessName: 'Example',
        otherNames: ['Example Traders', 'Ex Co'],
        place: 'Pune',
        competitors: ['rival.in', 'juvilit.com', 'dyrect.co'],
      },
    })
    expect(push).toHaveBeenCalledWith(`/b/${brandId}/reports/${RID}`)
  })

  it('uses the prospect that already exists for the site', async () => {
    await dom.mount(<CheckWebsiteScreen />, sessionAs('owner'))
    dom.type('in-site', 'https://example.com')
    dom.type('in-name', 'Example')
    dom.replies.push(
      {
        status: 409,
        body: {
          error: {
            code: 'prospect_exists',
            message: 'This website is already in the prospects list.',
            details: { brandId },
          },
        },
      },
      { status: 201, body: { reportId: RID } },
    )
    await dom.submit('Check this website')
    expect(dom.writes()[1]?.url).toBe(`/api/v1/brands/${brandId}/reports`)
    expect(push).toHaveBeenCalledWith(`/b/${brandId}/reports/${RID}`)
  })

  it('shows the two needed fields first, folds the rest, has a back link and examples for competitors', async () => {
    await dom.mount(<CheckWebsiteScreen />, sessionAs('owner'))
    const more = dom.host.querySelector<HTMLDetailsElement>('details.rep-more')
    expect(more?.open).toBe(false)
    expect(more?.querySelector('summary')?.textContent).toBe('Add more detail (optional)')
    for (const id of ['in-others', 'in-place', 'in-comp-0', 'in-comp-1', 'in-comp-2'])
      expect(more?.querySelector(`#${id}`)).not.toBeNull()
    for (const id of ['in-site', 'in-name']) expect(more?.querySelector(`#${id}`)).toBeNull()
    expect(dom.field('in-comp-0')?.getAttribute('placeholder')).toBe('example.com')
    expect(dom.text()).toContain('A full link is fine: we keep only the domain.')
    expect(dom.host.querySelector('.rep-form-col a[href="/brands"]')?.textContent).toBe('Back to all brands')
  })

  it('opens the folded part when the core refuses one of its fields', async () => {
    await dom.mount(<CheckWebsiteScreen />, sessionAs('owner'))
    dom.type('in-site', 'https://example.com')
    dom.type('in-name', 'Example')
    dom.replies.push(
      { status: 201, body: { brandId } },
      {
        status: 400,
        body: {
          error: {
            code: 'invalid_request',
            message: 'x',
            details: [{ path: 'competitors.1', message: 'That is not a website.' }],
          },
        },
      },
    )
    await dom.submit('Check this website')
    expect(dom.host.querySelector<HTMLDetailsElement>('details.rep-more')?.open).toBe(true)
    expect(dom.host.querySelector('#in-comp-1-error')?.textContent).toBe('That is not a website.')
  })

  it('a person who is not the owner gets one sentence and no form', async () => {
    await dom.mount(<CheckWebsiteScreen />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Only the platform owner can check a website.')
    expect(dom.field('in-site')).toBeNull()
  })
})

describe('the report screen', () => {
  it('shows the stages and "4 of 10" while it runs, asks again, and goes on when it is ready', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    dom.replies.push({
      status: 200,
      body: report({
        state: 'running',
        progress: { stage: 'ask', done: 4, of: 10 },
        findings: [],
        probes: [],
        summary: null,
        score: null,
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    expect(dom.text()).toContain('Read the site')
    expect(dom.text()).toContain('4 of 10')
    expect(dom.text()).toContain('You can leave this page; the report keeps going.')
    dom.replies.push({ status: 200, body: report() })
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS)
    })
    await dom.settle()
    expect(dom.text()).toContain('62')
    expect(dom.text()).not.toContain('4 of 10')
    expect(dom.calls.filter((c) => c.method === 'GET')).toHaveLength(2)
  })

  it('a failed report shows the reason and Try again, which starts it again', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        state: 'failed',
        score: null,
        findings: [],
        probes: [],
        summary: null,
        failure: { stage: 'read', code: 'unreachable', message: 'We could not reach that website.' },
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    expect(dom.text()).toContain(
      'The report stopped while reading the site. We could not reach that website.',
    )
    dom.replies.push({ status: 201, body: { reportId: NEW_ID } })
    await dom.click('Try again')
    expect(dom.writes()[0]).toMatchObject({ url: `/api/v1/brands/${brandId}/reports`, method: 'POST' })
    expect(push).toHaveBeenCalledWith(`/b/${brandId}/reports/${NEW_ID}`)
  })

  it('a ready report has the score with its sentence, three Fix first rows worst first, and severity words', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    const text = dom.text()
    expect(text).toContain('62')
    expect(text).toContain('The site works, but the fixes below will help people and search engines find it.')
    expect(text).toContain('Up 4 since the report before')
    expect(card('ai')).toContain('1 of 1 AI answers')
    const fixFirst = [...dom.host.querySelectorAll('.rep-finding')]
      .slice(0, 3)
      .map((li) => li.textContent ?? '')
    expect(fixFirst[0]).toContain('High')
    expect(fixFirst[1]).toContain('High')
    expect(fixFirst[2]).toContain('Medium')
    expect(text).toContain('Show all 5 findings')
    expect(text).toContain('Search engines show the title.')
    expect(text).toContain('23 pages read')
    expect(text).toContain('AI answers from Claude with web search')
    expect(text).not.toMatch(/guarantee/i)
    await dom.click('Show all 5 findings')
    expect(dom.text()).toContain('Low')
  })

  it('shows "Not measured" for a question that could not be asked, never zero', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    const rows = [...dom.host.querySelectorAll('.rep-table tbody tr')]
    expect(rows[1]?.textContent).toContain('Not measured')
    expect(rows[0]?.textContent).toContain('Yes')
  })

  it('a question button never takes the sign-in page layout class, which made every row as tall as the screen', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    const buttons = [...dom.host.querySelectorAll('.rep-table tbody button')]
    expect(buttons.length).toBeGreaterThan(0)
    for (const b of buttons) {
      expect(b.classList.contains('bare')).toBe(false)
      expect(b.classList.contains('rep-q')).toBe(true)
    }
  })

  it('shows the cost line to the owner only, inside the owner panel', async () => {
    dom.replies.push({ status: 200, body: report({ costUsdMicros: '410000' }) })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    expect(ownerPanel()?.textContent).toContain('Cost for us, not in the PDF: $0.410000')
    dom.stop()
    dom = new Dom()
    dom.start()
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('Cost for us')
    expect(dom.buttons('Run again')).toHaveLength(0)
    expect(dom.host.querySelector('a[href$="/pdf"]')?.textContent).toBe('Download PDF')
  })

  it('emptying the question list disables Run again with these and says why', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    expect(dom.button('Run again with these').disabled).toBe(false)
    await removeQuestion(1)
    await removeQuestion(0)
    expect(dom.button('Run again with these').disabled).toBe(true)
    expect(dom.text()).toContain('Keep at least one question to run again.')
  })

  it('Run again with these sends the edited list', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    dom.type('q-0', 'Which film lasts longest?')
    await removeQuestion(1)
    dom.replies.push({ status: 201, body: { reportId: NEW_ID } })
    await dom.click('Run again with these')
    expect(dom.writes()[0]).toMatchObject({
      url: `/api/v1/brands/${brandId}/reports/${RID}/rerun`,
      body: { questions: ['Which film lasts longest?'] },
    })
  })

  it('a partial report says what was skipped', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        partial: true,
        partialReasons: ['The cost limit was reached after 3 of 10 questions.'],
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    expect(dom.text()).toContain('This report is partial.')
    expect(dom.text()).toContain('The cost limit was reached after 3 of 10 questions.')
  })
})

const comparison = (over: Record<string, unknown> = {}) => ({
  previousReportId: NEW_ID,
  previousAt: '2026-11-16T10:00:00.000Z',
  scoreChange: 6,
  fixed: [{ id: 'old_one', severity: 'high', title: 'Your home page had no title.' }],
  newlyBroken: [{ id: 'new_one', severity: 'medium', title: 'Your site has slow pages.' }],
  stillOpen: [{ id: 'med_one', severity: 'medium', title: 'Your site has no sitemap.' }],
  aiNamedChange: 'about_the_same',
  aiNamedBefore: 6,
  aiNamedAfter: 9,
  citedBefore: 0,
  citedAfter: 1,
  askedBefore: 30,
  askedAfter: 30,
  sameQuestions: true,
  competitorsSeen: ['rival.in'],
  newCompetitors: ['rival.in'],
  ...over,
})

describe('the report screen, since last month', () => {
  it('shows the score change, what was fixed, the new problems and the AI count with the old one', async () => {
    dom.replies.push({ status: 200, body: report({ source: 'monthly', comparison: comparison() }) })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    const text = dom.text()
    expect(text).toContain('Since last month')
    expect(text).toContain('The score is up 6 points.')
    expect(text).toContain('Fixed')
    expect(text).toContain('Your home page had no title.')
    expect(text).toContain('New problems')
    expect(text).toContain('Your site has slow pages.')
    expect(text).toContain('Named in 9 of 30 answers (was 6 of 30).')
    expect(text).toContain('About the same as last time. AI answers vary from run to run.')
    expect(text).not.toMatch(/trend|improved|worse/i)
    expect(text).toContain('The questions are the same as last time')
    expect(text).toContain('We check your website every month and show what changed.')
    // The old one-line change is not repeated beside the score.
    expect(text).not.toContain('since the report before')
  })

  it('says in one calm line when nothing was fixed or broke, and warns when the questions changed', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        comparison: comparison({ fixed: [], newlyBroken: [], sameQuestions: false, scoreChange: 0 }),
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(dom.text()).toContain('The score has not changed.')
    expect(dom.text()).toContain('The same findings as last time: none fixed, none new.')
    expect(dom.text()).not.toContain('None.')
    expect(dom.text()).not.toContain('New problems')
    expect(dom.text()).toContain('Some questions are different from last time')
    expect(dom.text()).not.toContain('We check your website every month')
  })

  it('says a move is bigger than chance only when the server says so, and says too few when it cannot tell', async () => {
    dom.replies.push({
      status: 200,
      body: report({ comparison: comparison({ aiNamedChange: 'more', aiNamedBefore: 3, aiNamedAfter: 15 }) }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(dom.text()).toContain('More answers name you than last time, by more than chance explains.')
    dom.stop()
    dom = new Dom()
    dom.start()
    dom.replies.push({
      status: 200,
      body: report({ comparison: comparison({ aiNamedChange: 'too_few', askedBefore: 10, askedAfter: 30 }) }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Too few answers to say whether this changed.')
  })

  it('shows each question as "2 of 3" and counts answers, not questions, on a repeated report', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        probes: [
          probe('Which film is best?', { named: true, timesAsked: 3, timesNamed: 2, timesCited: 0 }),
          probe('Who installs film in Pune?', { named: false, timesAsked: 3, timesNamed: 0, timesCited: 0 }),
        ],
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(card('ai')).toContain('2 of 6 AI answers')
    expect(dom.text()).toContain('2 of 3')
    expect(dom.text()).toContain('Each question is asked three times')
  })

  it('has no block for a first report', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(dom.text()).not.toContain('Since last month')
    expect(dom.text()).toContain('Up 4 since the report before')
  })

  it('names the check "since the last check" when the report before is not about a month old', async () => {
    dom.replies.push({
      status: 200,
      body: report({ comparison: comparison({ previousAt: '2026-12-14T10:00:00.000Z' }) }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Since the last check')
  })
})

const repeated = (question: string, timesNamed: number, over: Record<string, unknown> = {}) =>
  probe(question, { named: timesNamed > 0, timesAsked: 3, timesNamed, timesCited: 0, ...over })
const engine = (over: Record<string, unknown> = {}) => ({
  engine: 'gemini',
  model: 'gemini-3.5-flash-lite',
  status: 'ok',
  note: null,
  probes: [
    repeated('Which film is best?', 3, {
      answer: 'Gemini says Example is best.',
      competitorsNamed: ['rival.in'],
    }),
    repeated('Who installs film in Pune?', 1),
  ],
  ...over,
})
const withGemini = (over: Record<string, unknown> = {}) =>
  report({
    probes: [repeated('Which film is best?', 2), repeated('Who installs film in Pune?', 0)],
    engines: [engine()],
    ...over,
  })

describe('the report screen, Gemini beside Claude (platform owner only)', () => {
  it("shows the platform owner both counts apart, the stand-in note and Gemini's answers", async () => {
    dom.replies.push({ status: 200, body: withGemini() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    const text = dom.text()
    expect(text).toContain('Gemini, for you only')
    expect(text).toContain('Named in 2 of 6 Claude answers and 4 of 6 Gemini answers.')
    // Claude's own card is unchanged: Gemini is never added to it, and appears only in the owner panel.
    expect(card('ai')).toContain('2 of 6 AI answers')
    expect(card('ai')).not.toMatch(/gemini/i)
    expect(ownerPanel()?.textContent).toContain('Gemini, for you only')
    expect(ownerPanel()?.open).toBe(false)
    const outside = dom.text().replace(ownerPanel()?.textContent ?? '', '')
    expect(outside).not.toMatch(/gemini/i)
    expect(text).toContain('close stand-in for the Gemini app, not an exact copy')
    expect(text).toContain('Only you see this part.')
    expect(text).toContain('3 of 3')
    expect(text).toContain('rival.in')
    expect(text).not.toContain('Gemini was not checked')
  })

  it('shows a customer nothing of Gemini, even if a reply carried it', async () => {
    for (const role of ['brand_admin', 'viewer'] as const) {
      dom.stop()
      dom = new Dom()
      dom.start()
      dom.replies.push({
        status: 200,
        body: withGemini({
          comparison: comparison({
            engines: [
              {
                engine: 'gemini',
                aiNamedChange: 'more',
                aiNamedBefore: 3,
                aiNamedAfter: 15,
                citedBefore: 0,
                citedAfter: 0,
                askedBefore: 30,
                askedAfter: 30,
              },
            ],
          }),
        }),
      })
      await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs(role))
      expect(card('ai')).toContain('2 of 6 AI answers')
      expect(ownerPanel()).toBeNull()
      expect(dom.text()).not.toMatch(/gemini/i)
      expect(dom.text()).not.toContain('stand-in')
    }
  })

  it('says in one plain sentence why Gemini was not checked', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ status: 'not_set_up', probes: [] }, 'Gemini was not checked this time: it is not set up yet.'],
      [
        { status: 'unavailable', probes: [], note: 'Google refused the Gemini key.' },
        'Gemini was not checked this time: it was not available.',
      ],
      [{ status: 'cost_limit' }, 'Gemini answered only some questions this time: it reached its cost limit.'],
    ]
    for (const [over, sentence] of cases) {
      dom.stop()
      dom = new Dom()
      dom.start()
      dom.replies.push({ status: 200, body: withGemini({ engines: [engine(over)] }) })
      await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
      expect(dom.text()).toContain(sentence)
      if (over.note) expect(dom.text()).toContain(String(over.note))
      if ((over.probes as unknown[] | undefined)?.length === 0)
        expect(dom.text()).not.toContain('Gemini answers.')
    }
  })

  it('compares Gemini month on month on its own answers, with the same careful words', async () => {
    dom.replies.push({
      status: 200,
      body: withGemini({
        comparison: comparison({
          engines: [
            {
              engine: 'gemini',
              aiNamedChange: 'too_few',
              aiNamedBefore: 1,
              aiNamedAfter: 4,
              citedBefore: 0,
              citedAfter: 0,
              askedBefore: 6,
              askedAfter: 6,
            },
          ],
        }),
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    expect(dom.text()).toContain('Gemini: Named in 4 of 6 answers (was 1 of 6).')
    expect(dom.text()).toContain('Too few answers to say whether this changed.')
    expect(dom.text()).not.toMatch(/trend|improved|worse/i)
  })

  it('an older report without engines shows the owner no Gemini panel', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    expect(dom.text()).not.toMatch(/gemini/i)
  })
})

describe('the Search list', () => {
  it('says what to do when there is no report, and offers Run a report to the owner only', async () => {
    dom.replies.push({ status: 200, body: { reports: [] } })
    await dom.mount(<SearchReportsScreen brandId={brandId} />, sessionAs('owner'))
    expect(dom.text()).toContain('No report yet. Run one to see how findable this site is.')
    expect(dom.buttons('Run a report')).toHaveLength(1)
    dom.stop()
    dom = new Dom()
    dom.start()
    dom.replies.push({ status: 200, body: { reports: [] } })
    await dom.mount(<SearchReportsScreen brandId={brandId} />, sessionAs('viewer'))
    expect(dom.buttons('Run a report')).toHaveLength(0)
  })

  it('lists the reports with the score change between two', async () => {
    dom.replies.push({
      status: 200,
      body: {
        reports: [
          {
            id: RID,
            createdAt: T,
            siteUrl: 'https://www.greenleaf.example/',
            state: 'ready',
            score: 66,
            scoreChange: 4,
            partial: false,
          },
          {
            id: NEW_ID,
            createdAt: '2026-12-01T10:00:00.000Z',
            siteUrl: 'https://old.example/shop',
            state: 'ready',
            score: 62,
            scoreChange: null,
            partial: true,
          },
        ],
      },
    })
    await dom.mount(<SearchReportsScreen brandId={brandId} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Score 66 out of 100')
    expect(dom.text()).toContain('Up 4 since the report before')
    expect(dom.text()).toContain('Partial')
  })

  it('gives each row the score with its word, an arrow for the change, the date in India time and what Partial means', async () => {
    dom.replies.push({
      status: 200,
      body: {
        reports: [
          {
            id: RID,
            createdAt: T,
            siteUrl: 'https://www.greenleaf.example/',
            state: 'ready',
            score: 88,
            scoreChange: -3,
            partial: true,
          },
          {
            id: NEW_ID,
            createdAt: '2026-12-01T10:00:00.000Z',
            siteUrl: 'https://old.example/shop',
            state: 'ready',
            score: 40,
            scoreChange: null,
            partial: false,
          },
        ],
      },
    })
    await dom.mount(<SearchReportsScreen brandId={brandId} />, sessionAs('viewer'))
    const rows = [...dom.host.querySelectorAll('.rep-row')].map((r) => r.textContent ?? '')
    // 10:03 UTC is 15:33 in India.
    expect(rows[0]).toContain('16 Dec 2026, 15:33 IST')
    expect(rows[0]).toContain('Score 88 out of 100')
    // The site each report is about, without the https or the www.
    expect(rows[0]).toContain('greenleaf.example')
    expect(rows[0]).not.toContain('https://')
    expect(rows[1]).toContain('old.example/shop')
    expect(rows[0]).toContain('Strong')
    expect(rows[0]).toContain('▼')
    expect(rows[0]).toContain('Down 3 since the report before')
    expect(rows[0]).toContain('Some checks were not finished. The report says which.')
    expect(dom.host.querySelector('.rep-row .tag.warn')?.getAttribute('title')).toBe(
      'Some checks were not finished. The report says which.',
    )
    expect(rows[1]).toContain('Weak')
    expect(rows[1]).not.toContain('▲')
    expect(rows[1]).not.toContain('▼')
    expect(rows[1]).not.toContain('Some checks were not finished')
  })
})

const listed = (over: Record<string, unknown>) => ({
  id: RID,
  createdAt: T,
  siteUrl: 'https://greenleaf.example/',
  state: 'ready',
  score: 66,
  scoreChange: null,
  partial: false,
  ...over,
})

describe('the Reports list, to read and take away', () => {
  it('gives each finished report its PDF, and none to one still being made', async () => {
    dom.replies.push({
      status: 200,
      body: { reports: [listed({}), listed({ id: NEW_ID, state: 'running', score: null })] },
    })
    await dom.mount(<SearchReportsScreen brandId={brandId} />, sessionAs('viewer'))
    const links = [...dom.host.querySelectorAll<HTMLAnchorElement>('.rep-row a[download]')]
    expect(links.map((a) => a.getAttribute('href'))).toEqual([`/api/v1/brands/${brandId}/reports/${RID}/pdf`])
    expect(links[0]!.getAttribute('aria-label')).toBe('Download PDF of the report of 16 Dec 2026, 15:33 IST')
  })

  it('shows the score over time, oldest first, for the site of the newest report only', async () => {
    dom.replies.push({
      status: 200,
      body: {
        reports: [
          listed({ score: 72 }),
          listed({
            id: NEW_ID,
            createdAt: '2026-11-16T10:00:00.000Z',
            siteUrl: 'https://www.greenleaf.example',
            score: 66,
          }),
          listed({
            id: brandId,
            createdAt: '2026-11-01T10:00:00.000Z',
            siteUrl: 'https://old.example',
            score: 40,
          }),
        ],
      },
    })
    await dom.mount(<SearchReportsScreen brandId={brandId} />, sessionAs('viewer'))
    const points = [...dom.host.querySelectorAll('.rep-trend li')].map((li) => li.textContent)
    expect(points).toEqual(['16 Nov66 out of 100', '16 Dec72 out of 100'])
    expect(dom.text()).toContain('Score over time: greenleaf.example')
  })

  it('draws no line from a single score', async () => {
    dom.replies.push({ status: 200, body: { reports: [listed({})] } })
    await dom.mount(<SearchReportsScreen brandId={brandId} />, sessionAs('viewer'))
    expect(dom.host.querySelector('.rep-trend')).toBeNull()
  })
})

describe('the report screen, the result first', () => {
  it('leads with two cards: site health with its word, and Claude answers that name you, with one noise sentence', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        probes: [
          probe('Which film is best?', {
            named: true,
            cited: true,
            timesAsked: 3,
            timesNamed: 2,
            timesCited: 1,
          }),
          probe('Who installs film in Pune?', { timesAsked: 3, timesNamed: 0, timesCited: 0 }),
        ],
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    const cards = [...dom.host.querySelectorAll('.rep-stat')]
    expect(cards.map((c) => c.getAttribute('data-stat'))).toEqual(['health', 'ai'])
    expect(dom.text()).toContain('The next check shows what you fixed.')
    // The cards come before the findings.
    const fixFirst = [...dom.host.querySelectorAll('h2')].find((h) => h.textContent === 'Fix first')
    expect(cards[0]!.compareDocumentPosition(fixFirst!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(card('health')).toContain('Site health')
    expect(card('health')).toContain('62 out of 100')
    expect(card('health')).toContain('Needs work')
    expect(card('ai')).toContain('2 of 6 AI answers')
    expect(card('ai')).toContain('Your website was cited in 1 of 6.')
    expect(dom.text().split('AI answers vary from run to run, so take this count').length - 1).toBe(1)
  })

  it('says plainly when the AI answers or the score were not measured', async () => {
    dom.replies.push({ status: 200, body: report({ probes: [], score: null }) })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(card('health')).toContain('Not scored')
    expect(card('ai')).toContain('Not measured')
    expect(card('ai')).toContain('AI answers were not measured for this report.')
  })

  it('the word follows the same bands as the score sentence', () => {
    expect(healthWord(100)).toBe('Strong')
    expect(healthWord(HEALTH_BANDS.strong)).toBe('Strong')
    expect(healthWord(HEALTH_BANDS.strong - 1)).toBe('Needs work')
    expect(healthWord(HEALTH_BANDS.needsWork)).toBe('Needs work')
    expect(healthWord(HEALTH_BANDS.needsWork - 1)).toBe('Weak')
    expect(healthWord(0)).toBe('Weak')
  })

  it('does not print a summary sentence that repeats a headline figure, and prints the rest as written', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        summary: {
          summary:
            'Your site scores 62 out of 100. You were named in 1 of 1 AI answers. Start with the home page title.',
          findings: [],
        },
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Start with the home page title.')
    expect(dom.text()).not.toContain('Your site scores 62 out of 100.')
    expect(dom.text()).not.toContain('You were named in 1 of 1 AI answers.')
  })

  it('keeps a summary that repeats nothing, and drops the paragraph when every sentence was a repeat', () => {
    const totals = { named: 3, asked: 10 }
    expect(summaryWithoutRepeats('We read 23 pages. Fix the title first.', 62, totals)).toBe(
      'We read 23 pages. Fix the title first.',
    )
    expect(summaryWithoutRepeats('Your score is 62. AI named you in 3 of 10 answers.', 62, totals)).toBe('')
    // A number that only looks like the score, in a sentence about something else, stays.
    expect(summaryWithoutRepeats('We read 62 pages.', 62, totals)).toBe('We read 62 pages.')
  })
})

describe('the report screen, findings', () => {
  it('shows a severity chip with its word, a short bold title and one grey line, with the action folded away', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        findings: [
          finding(
            'ai_cannot_read_pages',
            'high',
            'Your pages look empty to ChatGPT, Claude and Perplexity. They do not run JavaScript, so they cannot read pages that are drawn in the browser. Google can.',
          ),
        ],
        summary: {
          summary: 'x',
          findings: [
            {
              id: 'ai_cannot_read_pages',
              meaning: 'AI cannot see your words.',
              action: 'Send the text with the page.',
            },
          ],
        },
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    const summary = dom.host.querySelector('.rep-finding summary')
    expect(summary?.querySelector('.tag')?.textContent).toContain('High')
    expect(summary?.querySelector('.tag')?.classList.contains('sev-high')).toBe(true)
    expect(summary?.querySelector('b')?.textContent).toBe('Your pages look empty to AI assistants')
    expect(summary?.querySelector('.rep-meaning')?.textContent).toBe('AI cannot see your words.')
    expect(summary?.textContent).not.toContain('Send the text with the page.')
    const detail = dom.host.querySelector('.rep-finding .rep-detail')?.textContent ?? ''
    expect(detail).toContain('What to do. Send the text with the page.')
    // The full finding is still there, in the folded part.
    expect(detail).toContain('Google can.')
  })

  it('a short title falls back to the first sentence, and a one-sentence finding is not repeated', () => {
    expect(shortTitle({ id: 'home_title_missing', title: 'Your home page has no title.' })).toBe(
      'Your home page has no title',
    )
    expect(shortTitle({ id: 'unknown_rule', title: 'First part. Second part.' })).toBe('First part')
  })
})

describe('the report screen, the owner panel', () => {
  it('puts the owner tools in one closed panel marked Owner only, with a lock', async () => {
    dom.replies.push({ status: 200, body: withGemini({ costUsdMicros: '410000' }) })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    const panels = dom.host.querySelectorAll('details.rep-owner')
    expect(panels).toHaveLength(1)
    const panel = panels[0] as HTMLDetailsElement
    expect(panel.open).toBe(false)
    expect(panel.querySelector('summary')?.textContent).toContain('Owner only')
    expect(panel.querySelector('summary svg.rep-lock')?.getAttribute('aria-hidden')).toBe('true')
    expect(panel.textContent).toContain('Cost for us, not in the PDF')
    expect(panel.textContent).toContain('Gemini, for you only')
    expect(panel.querySelector('#q-0')).not.toBeNull()
    expect(panel.textContent).toContain('Run again with these')
    // A fold with no arrow read as a plain note: it now says what a click does.
    const toggle = panel.querySelector('summary .rep-owner-toggle')
    expect(toggle?.textContent).toContain('Show')
    expect(toggle?.textContent).toContain('Hide')
  })

  it('keeps every part of the report in one spaced column', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    const column = dom.host.querySelector('.stack-l.rep-column')
    expect(column).not.toBeNull()
    const parts = [...dom.host.querySelectorAll('section.panel, details.rep-owner')]
    expect(parts.length).toBeGreaterThan(3)
    expect(parts.filter((part) => part.parentElement !== column)).toHaveLength(0)
  })

  it('does not list again the questions the table already shows, only any not asked', async () => {
    const titles = () => [...dom.host.querySelectorAll('h2')].map((h) => h.textContent)
    dom.replies.push({
      status: 200,
      body: report({ questions: ['Which film is best?', 'Who installs film in Pune?', 'Is film worth it?'] }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('brand_admin'))
    expect(titles()).not.toContain('Questions asked')
    const left = [...dom.host.querySelectorAll('h2')].find((h) => h.textContent === 'Questions not asked')
    expect([...(left?.parentElement?.querySelectorAll('li') ?? [])].map((li) => li.textContent)).toEqual([
      'Is film worth it?',
    ])
  })

  it('a customer sees no panel, no question editor and no remove button', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('brand_admin'))
    expect(ownerPanel()).toBeNull()
    expect(dom.text()).not.toContain('Owner only')
    expect(dom.field('q-0')).toBeNull()
    expect(removeButtons()).toHaveLength(0)
    expect(dom.text()).not.toContain('Questions asked')
    expect(dom.text()).toContain('Who installs film in Pune?')
  })

  it('each remove button names its question, and the last removal can be undone', async () => {
    dom.replies.push({ status: 200, body: report() })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('owner'))
    expect(removeButtons().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Remove: Which film is best?',
      'Remove: Who installs film in Pune?',
    ])
    expect(dom.buttons('Remove')).toHaveLength(0)
    await removeQuestion(1)
    expect(dom.text()).toContain('Removed “Who installs film in Pune?”.')
    expect(removeButtons()).toHaveLength(1)
    await dom.click('Undo')
    expect(removeButtons().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Remove: Which film is best?',
      'Remove: Who installs film in Pune?',
    ])
    expect(dom.buttons('Undo')).toHaveLength(0)
    dom.replies.push({ status: 201, body: { reportId: NEW_ID } })
    await dom.click('Run again with these')
    expect(dom.writes()[0]).toMatchObject({
      body: { questions: ['Which film is best?', 'Who installs film in Pune?'] },
    })
  })
})

describe('the report screen, who was named instead', () => {
  it('shows small chips, the competitors first, and a green None named when no one else was', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        probes: [
          probe('Which film is best?', {
            competitorsNamed: ['rival.in'],
            otherDomains: ['other.example', 'rival.in'],
          }),
          probe('Who installs film in Pune?', { otherDomains: [], competitorsNamed: [] }),
        ],
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    const rows = [...dom.host.querySelectorAll('.rep-table tbody tr')]
    const chips = [...rows[0]!.querySelectorAll('.rep-chip')]
    expect(chips.map((c) => c.firstChild?.textContent)).toEqual(['rival.in', 'other.example'])
    expect(chips[0]!.classList.contains('comp')).toBe(true)
    expect(chips[0]!.textContent).toContain('(a competitor)')
    expect(chips[1]!.classList.contains('comp')).toBe(false)
    const none = rows[1]!.querySelector('.tag.ok')
    expect(none?.textContent).toBe('None named')
    expect(rows[1]!.textContent).not.toContain('—')
  })

  it('adds up how often each competitor was named, most first, over the questions that were answered', async () => {
    dom.replies.push({
      status: 200,
      body: report({
        probes: [
          probe('Which film is best?', { competitorsNamed: ['rival.in', 'other.in'] }),
          probe('Who installs film in Pune?', { competitorsNamed: ['other.in'] }),
          probe('What does film cost?', { notMeasured: true, answer: '' }),
        ],
      }),
    })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect([...dom.host.querySelectorAll('.rep-rivals li')].map((li) => li.textContent)).toEqual([
      'other.in: named in the answers to 2 of 2 questions',
      'rival.in: named in the answers to 1 of 2 questions',
    ])
  })

  it('leaves the sum out when no competitor was named', async () => {
    dom.replies.push({ status: 200, body: report({}) })
    await dom.mount(<SearchReportScreen brandId={brandId} reportId={RID} />, sessionAs('viewer'))
    expect(dom.host.querySelector('.rep-rivals')).toBeNull()
  })
})

describe('Prospects and the menu', () => {
  const prospect = (n: number, state: 'open' | 'closed') => ({
    brandId: `7a1b2c3d-0000-4000-8000-00000000b00${n}`,
    name: `Prospect ${n}`,
    siteUrl: `https://p${n}.example`,
    latestScore: 70 + n,
    latestAt: T,
    state,
  })

  it('All brands finds a business by name', async () => {
    const row = (n: number, name: string) => ({
      id: `7c77c301-7cb4-4c81-8551-1a0fbe6dce4${n}`,
      name,
      slug: name.toLowerCase().replace(/ /g, '-'),
      status: 'paused',
      role: 'platform_owner',
      selfServe: false,
    })
    dom.replies.push(
      { status: 200, body: { brands: [row(1, 'Aztek'), row(2, 'Greenleaf'), row(3, 'Blue Door')] } },
      { status: 200, body: { prospects: [] } },
    )
    await dom.mount(<AllBrandsScreen single={false} />, sessionAs('owner'))
    const names = () => [...dom.host.querySelectorAll('.brandrow-name')].map((n) => n.textContent)
    expect(names()).toEqual(['Aztek', 'Greenleaf', 'Blue Door'])
    dom.type('brand-find', 'green')
    expect(names()).toEqual(['Greenleaf'])
    dom.type('brand-find', 'zzz')
    expect(names()).toEqual([])
    expect(dom.text()).toContain('No business matches that name.')
  })

  it('All brands shows Check a website and the Prospects list, closed ones collapsed, and closing one asks the core', async () => {
    dom.replies.push(
      {
        status: 200,
        body: {
          brands: [
            {
              id: brandId,
              name: 'Aztek',
              slug: 'aztek',
              status: 'active',
              role: 'platform_owner',
              selfServe: false,
            },
          ],
        },
      },
      { status: 200, body: { prospects: [prospect(1, 'open'), prospect(2, 'closed')] } },
      // The brand's own figures are not what this test reads; the tile copes with their absence.
      { status: 500, body: { error: { code: 'internal', message: 'x' } } },
    )
    await dom.mount(<AllBrandsScreen single={false} />, sessionAs('owner'))
    expect(dom.text()).toContain('Check a website')
    expect(dom.text()).toContain('Prospect 1')
    expect(dom.text()).toContain('Score 71')
    const closed = [...dom.host.querySelectorAll('details')].find((d) =>
      d.querySelector('summary')?.textContent?.startsWith('Closed'),
    )
    expect(closed?.textContent).toContain('Closed (1)')
    expect(closed?.hasAttribute('open')).toBe(false)
    // The customer list holds only the customer.
    expect([...dom.host.querySelectorAll('.panel')][0]?.textContent).not.toContain('Prospect 1')
    dom.replies.push(
      { status: 204 },
      { status: 200, body: { prospects: [prospect(2, 'closed'), { ...prospect(1, 'closed') }] } },
    )
    await dom.click('Close')
    expect(dom.writes()[0]).toMatchObject({
      url: `/api/v1/brands/${prospect(1, 'open').brandId}/prospect/close`,
      method: 'POST',
    })
  })

  it('a prospect’s menu has Search and Settings only; a customer’s has Search among the rest', () => {
    expect(menuFor('owner', 'prospect').map((e) => e.id)).toEqual(['search', 'settings'])
    expect(menuFor('owner').map((e) => e.id)).toContain('search')
    expect(menuFor('viewer').map((e) => e.id)).toContain('search')
    expect(menuFor('sales_contact').map((e) => e.id)).not.toContain('search')
  })
})
