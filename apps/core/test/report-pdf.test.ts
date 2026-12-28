import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, PDFRef, StandardFonts } from 'pdf-lib'
import type { ReportView } from '@mkt/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { renderReportPdf, winAnsiSafe, wrapText } from '../src/reports/pdf.ts'
import { addBrand, addUser, createStack, enrolledClient, type Stack, type TestClient } from './support.ts'

// Every string drawn on every page, in order: the content streams are decoded and the hex strings read as Latin-1.
async function textOf(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  let text = ''
  for (const page of doc.getPages()) {
    const contents = page.node.Contents()
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents]
    for (const ref of streams) {
      const stream = ref instanceof PDFRef ? doc.context.lookup(ref) : ref
      if (!(stream instanceof PDFRawStream)) continue
      const source = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
      for (const match of source.matchAll(/<([0-9a-fA-F]+)>\s*Tj/g)) {
        text += `${Buffer.from(match[1]!, 'hex').toString('latin1')}\n`
      }
    }
  }
  return { text, pages: doc.getPageCount() }
}

const ID = '11111111-1111-4111-8111-111111111111'
const finding = (i: number, severity: 'high' | 'medium' | 'low' = 'medium') => ({
  id: `rule_${i}`,
  severity,
  title: `Finding number ${i} that needs a fix.`,
  evidence: { urls: [`https://example.com/page-${i}`], value: null },
})
const view = (over: Partial<ReportView> = {}): ReportView => ({
  id: ID,
  state: 'ready',
  siteUrl: 'https://example.com',
  businessName: 'Example Traders',
  otherNames: [],
  place: null,
  competitors: [],
  rerunOf: null,
  progress: null,
  measurements: null,
  findings: [finding(1, 'high'), finding(2, 'low')],
  questions: ['Which shop is best?'],
  probes: [
    {
      question: 'Which shop is best?',
      answer: 'a',
      sources: [],
      named: true,
      namedSentence: null,
      cited: false,
      otherDomains: [],
      competitorsNamed: [],
      notMeasured: false,
    },
  ],
  summary: {
    summary: 'We read the site.',
    findings: [
      { id: 'rule_1', meaning: 'It matters.', action: 'Add a title.' },
      { id: 'rule_2', meaning: 'It helps a little.', action: 'Add a description.' },
    ],
  },
  score: 62,
  scoreChange: null,
  comparison: null,
  source: 'owner',
  partial: false,
  partialReasons: [],
  failure: null,
  createdAt: '2026-12-16T10:00:00.000Z',
  finishedAt: '2026-12-16T10:03:00.000Z',
  ...over,
})

describe('renderReportPdf', () => {
  it('has the business, the score, Fix first and the method note, and never the cost or an id', async () => {
    const { text, pages } = await textOf(await renderReportPdf(view({ costUsdMicros: '34000' })))
    expect(text).toContain('Example Traders')
    expect(text).toContain('62 out of 100')
    expect(text).toContain('Fix first')
    expect(text).toContain('this is a snapshot, not a promise')
    expect(text).toContain('Prepared with Marketing Sarathi')
    expect(text).not.toContain('costUsdMicros')
    expect(text).not.toContain('34000')
    expect(text).not.toContain(ID)
    expect(text).not.toMatch(/cost/i)
    expect(pages).toBeGreaterThanOrEqual(4)
  })

  it('adds a Since last month block only when the report has a comparison', async () => {
    const none = await textOf(await renderReportPdf(view()))
    expect(none.text).not.toContain('Since last month')
    const comparison = {
      previousReportId: ID,
      previousAt: '2026-11-16T10:00:00.000Z',
      scoreChange: 9,
      fixed: [{ id: 'a', severity: 'high' as const, title: 'The home page had no title.' }],
      newlyBroken: [],
      stillOpen: [],
      aiNamedChange: 'about_the_same' as const,
      aiNamedBefore: 6,
      aiNamedAfter: 9,
      citedBefore: 0,
      citedAfter: 1,
      askedBefore: 30,
      askedAfter: 30,
      sameQuestions: true,
      competitorsSeen: [],
      newCompetitors: [],
    }
    const { text } = await textOf(await renderReportPdf(view({ comparison })))
    expect(text).toContain('Since last month')
    expect(text).toContain('The score is up 9 points.')
    expect(text).toContain('Fixed: The home page had no title.')
    expect(text).toContain('New problems: none.')
    expect(text).toContain('Named in 9 of 30 answers (was 6 of 30).')
    expect(text).toContain('About the same as last time. AI answers vary from run to run.')
    expect(text).not.toMatch(/trend|improved|worse/i)
  })

  it('draws curly quotes and dashes as plain ones, and a rupee sign, Devanagari and an emoji as question marks, without failing', async () => {
    const odd = 'Price ₹500 – “quoted” नमस्ते 😀 done'
    const { text } = await textOf(
      await renderReportPdf(
        view({ businessName: odd, summary: { summary: odd, findings: [] }, findings: [finding(1)] }),
      ),
    )
    expect(text).toContain('Price ?500 - "quoted" ?????? ? done')
    expect([...text].every((c) => c === '\n' || c.charCodeAt(0) < 256)).toBe(true)
  })

  it('40 findings run to more than 3 pages', async () => {
    const findings = Array.from({ length: 40 }, (_, i) => finding(i + 1))
    const { pages } = await textOf(
      await renderReportPdf(view({ findings, summary: { summary: 'x', findings: [] } })),
    )
    expect(pages).toBeGreaterThan(3)
  })

  it('renders the same report to the same bytes, with the report’s own dates', async () => {
    const a = await renderReportPdf(view())
    const b = await renderReportPdf(view())
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
    const doc = await PDFDocument.load(a, { updateMetadata: false })
    expect(doc.getCreationDate()?.toISOString()).toBe('2026-12-16T10:03:00.000Z')
    expect(doc.getModificationDate()?.toISOString()).toBe('2026-12-16T10:03:00.000Z')
  })

  it('says so on the cover when the report is partial and shows an unmeasured question as such', async () => {
    const probe = view().probes[0]!
    const { text } = await textOf(
      await renderReportPdf(
        view({
          partial: true,
          partialReasons: ['The cost limit was reached after 3 of 10 questions.'],
          probes: [probe, { ...probe, question: 'And another?', notMeasured: true, named: false }],
        }),
      ),
    )
    expect(text).toContain('This report is partial')
    expect(text).toContain('The cost limit was reached after 3 of 10 questions.')
    expect(text).toContain('Not measured')
  })
})

describe('the phone-speed block', () => {
  const measurements = (speed: NonNullable<ReportView['measurements']>['speed']) => ({
    measuredAt: '2026-12-16T10:01:00.000Z',
    host: 'example.com',
    pagesRead: 1,
    pages: [],
    robots: { present: true, blocksSite: false, blocksAiCrawlers: [] },
    sitemap: { present: true, urls: 1 },
    llmsTxt: false,
    https: { redirects: true },
    foreignRedirect: null,
    duplicateTitleUrls: [],
    brokenLinks: [],
    speed,
  })

  it('shows the score with its word, the three numbers in plain words and the real-visitor sentence', async () => {
    const { text } = await textOf(
      await renderReportPdf(
        view({
          measurements: measurements({
            mobile: 42,
            status: 'ok',
            lcpMs: 5230,
            cls: 0.31,
            tbtMs: 840,
            field: null,
            note: null,
          }),
        }),
      ),
    )
    expect(text).toContain('How fast it loads on a phone')
    expect(text).toContain('42 out of 100: Slow')
    expect(text).toContain('The main part of the page appears after 5.2 seconds.')
    expect(text).toContain('The page jumps about while it loads.')
    expect(text).toContain('Google has too little data from real visitors')
  })

  it('says plainly when speed could not be measured, and leaves the block out with no measurements', async () => {
    const { text } = await textOf(
      await renderReportPdf(
        view({
          measurements: measurements({
            mobile: null,
            status: 'unavailable',
            note: "Google's speed check took too long to answer.",
          }),
        }),
      ),
    )
    expect(text).toContain('Phone speed could not be measured this time.')
    expect(text).toContain("Google's speed check took too long to answer.")
    const none = await textOf(await renderReportPdf(view()))
    expect(none.text).not.toContain('How fast it loads on a phone')
  })

  it('reads a report from before the fuller check: score only, or not measured', async () => {
    const scored = await textOf(await renderReportPdf(view({ measurements: measurements({ mobile: 93 }) })))
    expect(scored.text).toContain('93 out of 100: Fast')
    expect(scored.text).not.toContain('real visitors')
    const unmeasured = await textOf(
      await renderReportPdf(view({ measurements: measurements({ mobile: null }) })),
    )
    expect(unmeasured.text).toContain('Phone speed was not measured for this report.')
  })
})

describe('text wrapping', () => {
  it('never lets a line pass the width, even for an address with no spaces', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const long = `https://example.com/${'a-very-long-path-segment/'.repeat(12)} and some words after it`
    const lines = wrapText(long, font, 10, 200)
    expect(lines.length).toBeGreaterThan(3)
    for (const line of lines) expect(font.widthOfTextAtSize(line, 10)).toBeLessThanOrEqual(200)
    expect(lines.join('').replace(/ /g, '')).toBe(long.replace(/ /g, ''))
  })

  it('writes curly quotes, dashes and the ellipsis as plain characters', () => {
    expect(winAnsiSafe('Don’t ‘x’ “y” – — …')).toBe("Don't 'x' \"y\" - - ...")
  })

  it('says AI answers were not measured when no question could be asked, never "0 questions"', async () => {
    const unmeasured = {
      question: 'Which shop is best?',
      answer: '',
      sources: [],
      named: false,
      namedSentence: null,
      cited: false,
      otherDomains: [],
      competitorsNamed: [],
      notMeasured: true,
    }
    const { text } = await textOf(await renderReportPdf(view({ probes: [unmeasured] })))
    expect(text).toContain('AI answers were not measured for this report.')
    expect(text).not.toMatch(/asked 0|named in 0 answers/i)
  })

  it('keeps one question mark for each character it cannot draw', () => {
    expect(winAnsiSafe('a₹b😀c')).toBe('a?b?c')
  })
})

describe('the PDF route', () => {
  let stack: Stack
  let owner: TestClient
  let other: TestClient
  let brand: string
  const q = async (sql: string, params: unknown[] = []) => (await stack.db.admin.query(sql, params)).rows

  beforeAll(async () => {
    stack = await createStack({ withQueue: true, realAudit: true })
    brand = await addBrand(stack, 'pdf-brand')
    const brandB = await addBrand(stack, 'pdf-other')
    await addUser(stack, { email: 'owner@pdf.test', password: 'correct horse battery', platformOwner: true })
    await addUser(stack, {
      email: 'b@pdf.test',
      password: 'correct horse battery',
      role: 'brand_admin',
      brandId: brandB,
    })
    owner = (await enrolledClient(stack, 'owner@pdf.test', 'correct horse battery')).client
    other = (await enrolledClient(stack, 'b@pdf.test', 'correct horse battery')).client
  }, 120_000)
  afterAll(async () => stack?.close())

  const insert = async (state: string) =>
    (
      await q(
        `insert into app.site_report (brand_id, state, site_url, business_name, score, findings, probes, summary, finished_at)
         values ($1, $2, 'https://example.com', 'Example Traders', 62, '[]'::jsonb, '[]'::jsonb, $3::jsonb, now()) returning id`,
        [brand, state, JSON.stringify({ summary: 'We read the site.', findings: [] })],
      )
    )[0].id as string

  it('a ready report downloads as a PDF with the safe headers', async () => {
    const id = await insert('ready')
    const res = await owner.request('GET', `/api/v1/brands/${brand}/reports/${id}/pdf`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="example\.com-report-\d{4}-\d{2}-\d{2}\.pdf"$/,
    )
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.bytes.subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('a report that is not ready is 404, and so is another brand’s user', async () => {
    const queued = await insert('queued')
    expect((await owner.request('GET', `/api/v1/brands/${brand}/reports/${queued}/pdf`)).status).toBe(404)
    const ready = await insert('ready')
    expect((await other.request('GET', `/api/v1/brands/${brand}/reports/${ready}/pdf`)).status).toBe(404)
  })
})
