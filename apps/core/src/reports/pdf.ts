import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'
import { printable } from '../payments/gst.ts'
import type { MonthSummary } from './month-summary.ts'
import { answerCounts, SPEED_HEADING, speedWords, type ReportView } from '@mkt/shared'

// The report as a PDF, drawn with the standard fonts (no font files, no embedded programs). Every string is
// drawn, never interpreted; a character the standard fonts cannot show becomes '?'. The same report gives the same
// bytes: the dates in the file are the report's own.
const PAGE_W = 595
const PAGE_H = 842
const MARGIN = 50
const WIDTH = PAGE_W - MARGIN * 2
const BOTTOM = 70

const INK = rgb(0.1, 0.1, 0.12)
const MUTED = rgb(0.4, 0.4, 0.45)
const RULE = rgb(0.82, 0.82, 0.85)
const SEVERITY_COLOUR = {
  high: rgb(0.72, 0.15, 0.15),
  medium: rgb(0.7, 0.45, 0.05),
  low: rgb(0.35, 0.4, 0.45),
}
const SEVERITY_WORD = { high: 'High', medium: 'Medium', low: 'Low' } as const

// The typographic characters AI text is full of, written as the plain ones the font has.
const PLAIN: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u2026': '...',
}

// Printable Latin-1 only: one '?' for each character outside it (an emoji counts once).
export function winAnsiSafe(text: string): string {
  let out = ''
  for (const ch of text) {
    if (PLAIN[ch] !== undefined) {
      out += PLAIN[ch]
      continue
    }
    const c = ch.codePointAt(0)!
    if (c === 9 || c === 10 || c === 13) out += ' '
    else if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) out += ch
    else out += '?'
  }
  return out
}

// Lines no wider than `width`; a word wider than a line is cut where it overflows.
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = []
  let line = ''
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width
  for (const word of winAnsiSafe(text).split(' ')) {
    if (word === '') continue
    let rest = word
    while (!fits(rest)) {
      if (line !== '') {
        lines.push(line)
        line = ''
      }
      let cut = rest.length - 1
      while (cut > 1 && !fits(rest.slice(0, cut))) cut -= 1
      lines.push(rest.slice(0, cut))
      rest = rest.slice(cut)
    }
    const candidate = line === '' ? rest : `${line} ${rest}`
    if (fits(candidate)) line = candidate
    else {
      lines.push(line)
      line = rest
    }
  }
  if (line !== '') lines.push(line)
  return lines.length > 0 ? lines : ['']
}

const dayOf = (iso: string): string => iso.slice(0, 10)

class Writer {
  readonly doc: PDFDocument
  readonly regular: PDFFont
  readonly bold: PDFFont
  private page!: PDFPage
  private y = 0

  constructor(doc: PDFDocument, regular: PDFFont, bold: PDFFont) {
    this.doc = doc
    this.regular = regular
    this.bold = bold
    this.newPage()
  }

  newPage(): void {
    this.page = this.doc.addPage([PAGE_W, PAGE_H])
    this.y = PAGE_H - MARGIN
  }

  ensure(height: number): void {
    if (this.y - height < BOTTOM) this.newPage()
  }

  gap(h: number): void {
    this.y -= h
  }

  text(
    text: string,
    options: {
      size?: number
      bold?: boolean
      colour?: ReturnType<typeof rgb>
      x?: number
      width?: number
      lead?: number
    } = {},
  ): void {
    const size = options.size ?? 11
    const font = options.bold ? this.bold : this.regular
    const lead = options.lead ?? size * 1.4
    const x = options.x ?? MARGIN
    for (const line of wrapText(text, font, size, options.width ?? WIDTH - (x - MARGIN))) {
      this.ensure(lead)
      this.y -= lead
      this.page.drawText(line, { x, y: this.y, size, font, color: options.colour ?? INK })
    }
  }

  rule(): void {
    this.ensure(10)
    this.y -= 6
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE_W - MARGIN, y: this.y },
      thickness: 0.6,
      color: RULE,
    })
    this.y -= 4
  }

  heading(text: string): void {
    this.ensure(40)
    this.gap(10)
    this.text(text, { size: 15, bold: true })
    this.gap(4)
  }

  // A row of cells: each is wrapped in its own column; the row is as tall as its tallest cell.
  row(
    cells: { text: string; x: number; width: number; bold?: boolean; colour?: ReturnType<typeof rgb> }[],
  ): void {
    const size = 10
    const lead = size * 1.4
    const wrapped = cells.map((c) => wrapText(c.text, c.bold ? this.bold : this.regular, size, c.width))
    const rows = Math.max(...wrapped.map((w) => w.length))
    this.ensure(rows * lead + 6)
    const top = this.y
    cells.forEach((c, i) => {
      wrapped[i]!.forEach((line, n) => {
        this.page.drawText(line, {
          x: c.x,
          y: top - lead * (n + 1),
          size,
          font: c.bold ? this.bold : this.regular,
          color: c.colour ?? INK,
        })
      })
    })
    this.y = top - rows * lead - 6
    this.rule()
  }

  footers(): void {
    const pages = this.doc.getPages()
    pages.forEach((p, i) => {
      p.drawText('Prepared with Marketing Sarathi', {
        x: MARGIN,
        y: 36,
        size: 9,
        font: this.regular,
        color: MUTED,
      })
      const label = `Page ${i + 1} of ${pages.length}`
      p.drawText(label, {
        x: PAGE_W - MARGIN - this.regular.widthOfTextAtSize(label, 9),
        y: 36,
        size: 9,
        font: this.regular,
        color: MUTED,
      })
    })
  }
}

export type MonthPdfInput = MonthSummary & { businessName: string }

const NAMED_CHANGE_WORDS = {
  more: 'More answers name you than last time, by more than chance explains.',
  fewer: 'Fewer answers name you than last time, by more than chance explains.',
  about_the_same: 'About the same as last time. AI answers vary from run to run.',
  too_few: 'Too few answers to say whether this changed. AI answers vary from run to run.',
} as const

// "2 of 3" for a question asked several times, Yes or No for an older report's single answer.
const countOf = (times: number | undefined, p: ReportView['probes'][number], yes: boolean): string =>
  (p.timesAsked ?? 1) > 1 ? `${times ?? (yes ? 1 : 0)} of ${p.timesAsked}` : yes ? 'Yes' : 'No'

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const

export async function renderReportPdf(report: ReportView): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const when = new Date(report.finishedAt ?? report.createdAt)
  doc.setTitle(winAnsiSafe(`Website report: ${report.businessName}`))
  doc.setAuthor('Marketing Sarathi')
  doc.setCreator('Marketing Sarathi')
  doc.setProducer('Marketing Sarathi')
  doc.setCreationDate(when)
  doc.setModificationDate(when)
  const w = new Writer(
    doc,
    await doc.embedFont(StandardFonts.Helvetica),
    await doc.embedFont(StandardFonts.HelveticaBold),
  )
  const measuredOn = dayOf(report.measurements?.measuredAt ?? report.finishedAt ?? report.createdAt)

  // Page 1: the cover.
  w.gap(120)
  w.text('Website report', { size: 14, colour: MUTED })
  w.gap(6)
  w.text(report.businessName, { size: 30, bold: true, lead: 38 })
  w.text(report.siteUrl, { size: 13, colour: MUTED })
  w.gap(10)
  w.text(`Measured on ${measuredOn}`, { size: 12, colour: MUTED })
  w.gap(60)
  w.text(report.score === null ? 'No score' : `${report.score} out of 100`, {
    size: 40,
    bold: true,
    lead: 50,
  })
  w.text('Website health score', { size: 12, colour: MUTED })
  if (report.scoreChange !== null && report.scoreChange !== 0) {
    w.text(
      `${report.scoreChange > 0 ? 'Up' : 'Down'} ${Math.abs(report.scoreChange)} since the report before this one.`,
      { size: 12 },
    )
  }
  if (report.partial) {
    w.gap(30)
    w.text('This report is partial', { size: 12, bold: true })
    for (const reason of report.partialReasons) w.text(reason, { size: 11, colour: MUTED })
  }

  // Page 2: the summary and what to fix first.
  w.newPage()
  const explained = new Map((report.summary?.findings ?? []).map((f) => [f.id, f]))
  w.heading('Summary')
  w.text(report.summary?.summary ?? 'This report has no written summary.')
  const ordered = [...report.findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  const since = report.comparison
  if (since) {
    const days = (Date.parse(report.createdAt) - Date.parse(since.previousAt)) / 86_400_000
    w.heading(days >= 20 && days <= 45 ? 'Since last month' : 'Since the last check')
    if (since.scoreChange !== null) {
      w.text(
        since.scoreChange === 0
          ? 'The score has not changed.'
          : `The score is ${since.scoreChange > 0 ? 'up' : 'down'} ${Math.abs(since.scoreChange)} points.`,
      )
    }
    w.text(
      since.fixed.length === 0
        ? 'Fixed: nothing yet.'
        : `Fixed: ${since.fixed.map((f) => f.title).join(' ')}`,
    )
    w.text(
      since.newlyBroken.length === 0
        ? 'New problems: none.'
        : `New problems: ${since.newlyBroken.map((f) => f.title).join(' ')}`,
    )
    if (since.askedAfter > 0) {
      w.text(
        since.askedBefore === 0
          ? `Named in ${since.aiNamedAfter} of ${since.askedAfter} answers.`
          : `Named in ${since.aiNamedAfter} of ${since.askedAfter} answers (was ${since.aiNamedBefore} of ${since.askedBefore}).`,
      )
      if (since.askedBefore > 0) w.text(NAMED_CHANGE_WORDS[since.aiNamedChange], { colour: MUTED })
    }
  }
  w.heading('Fix first')
  if (ordered.length === 0) w.text('Nothing to fix in what we measured.')
  for (const f of ordered.slice(0, 3)) {
    w.ensure(60)
    w.text(f.title, { bold: true })
    const note = explained.get(f.id)
    if (note) w.text(note.action, { colour: MUTED })
    w.gap(6)
  }

  // Page 3: does an AI assistant mention the business.
  w.newPage()
  w.heading('Does an AI assistant mention you?')
  const asked = report.probes.filter((p) => !p.notMeasured)
  if (report.probes.length === 0) {
    w.text('No questions were asked of an AI assistant for this report.')
  } else if (asked.length === 0) {
    w.text('AI answers were not measured for this report.')
  } else {
    const counts = answerCounts(report.probes)
    w.text(
      `We asked ${asked.length} buyer questions${counts.asked > asked.length ? `, each one ${Math.round(counts.asked / asked.length)} times, because the answers differ from one run to the next` : ''}. Your business was named in ${counts.named} of ${counts.asked} answers and your website was cited in ${counts.cited}.`,
    )
    w.gap(8)
    w.row([
      { text: 'Question', x: MARGIN, width: 330, bold: true },
      { text: 'Named', x: MARGIN + 345, width: 60, bold: true },
      { text: 'Cited', x: MARGIN + 420, width: 60, bold: true },
    ])
    for (const p of report.probes) {
      w.row([
        { text: p.question, x: MARGIN, width: 330 },
        {
          text: p.notMeasured ? 'Not measured' : countOf(p.timesNamed, p, p.named),
          x: MARGIN + 345,
          width: 70,
        },
        { text: p.notMeasured ? '-' : countOf(p.timesCited, p, p.cited), x: MARGIN + 420, width: 60 },
      ])
    }
  }

  // Then phone speed and every finding.
  w.newPage()
  if (report.measurements) {
    const speed = speedWords(report.measurements.speed)
    w.heading(SPEED_HEADING)
    if (speed.verdict) w.text(speed.verdict, { size: 13, bold: true })
    for (const line of speed.lines) w.text(line, { colour: MUTED })
    w.gap(6)
  }
  w.heading('All findings')
  if (ordered.length === 0) w.text('Nothing to fix in what we measured.')
  for (const f of ordered) {
    w.ensure(80)
    w.text(`${SEVERITY_WORD[f.severity]}: ${f.title}`, { bold: true, colour: SEVERITY_COLOUR[f.severity] })
    const note = explained.get(f.id)
    if (note) {
      w.text(note.meaning)
      w.text(`What to do: ${note.action}`, { colour: MUTED })
    }
    for (const url of f.evidence.urls.slice(0, 5)) w.text(url, { size: 9, colour: MUTED, x: MARGIN + 12 })
    w.gap(8)
  }

  // The method note.
  w.heading('How this was measured')
  w.text(
    `Measured on ${measuredOn}. Search results change: this is a snapshot, not a promise. The score counts only what we could see on the pages we read.`,
    { colour: MUTED },
  )

  w.footers()
  return doc.save()
}

const longDate = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

const monthWords = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

// The monthly report as a page to keep or send: the same figures, in the same words, as the screen. A figure that
// is not there is not mentioned.
export async function renderMonthPdf(input: MonthPdfInput, now: Date): Promise<Uint8Array> {
  const { businessName, month, posts, decisions, website, renewsOn } = input
  const title = `Monthly report: ${monthWords(month)}`
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.setTitle(winAnsiSafe(`${title}, ${businessName}`))
  doc.setAuthor('Marketing Sarathi')
  doc.setCreator('Marketing Sarathi')
  doc.setProducer('Marketing Sarathi')
  doc.setCreationDate(now)
  doc.setModificationDate(now)
  const w = new Writer(
    doc,
    await doc.embedFont(StandardFonts.Helvetica),
    await doc.embedFont(StandardFonts.HelveticaBold),
  )
  w.text(title, { size: 22, bold: true, lead: 28 })
  // A name in a script this font lacks is left out: a line of question marks helps nobody.
  if (printable(businessName)) w.text(businessName, { size: 13, colour: MUTED })

  w.heading('The month in short')
  w.text(
    posts.planned === 0
      ? 'No posts were planned this month.'
      : `${posts.posted} of ${posts.planned} planned posts went out.`,
  )
  if (!website) w.text('No website check was made this month.')
  else {
    if (website.score !== null) {
      const by = website.scoreChange
      const change =
        by === null ? '' : by === 0 ? ', unchanged' : `, ${by > 0 ? 'up' : 'down'} ${Math.abs(by)}`
      w.text(`Your website scored ${website.score} out of 100${change}.`)
    }
    if (website.asked > 0) w.text(`AI assistants named you in ${website.named} of ${website.asked} answers.`)
  }
  if (posts.waiting > 0) w.text(`${posts.waiting} waiting for you.`)

  w.heading('How approvals went')
  w.text(`Approved: ${decisions.approved}`)
  w.text(`Sent back for changes: ${decisions.changesRequested}`)
  w.text(`Turned down: ${decisions.rejected}`)

  if (website && website.competitors.length > 0) {
    w.heading('Competitors the AI assistant named')
    for (const c of website.competitors)
      w.text(`${c.name}, named in the answers to ${c.questions} of ${website.questions} questions`)
  }
  if (website) {
    w.heading('What to fix on your website')
    if (website.toFix.length === 0) w.text('The check found nothing to fix.')
    else for (const fix of website.toFix) w.text(fix)
    if (website.openCount > 0)
      w.text(`${website.openCount} ${website.openCount === 1 ? 'thing' : 'things'} to fix in all.`, {
        colour: MUTED,
      })
  }

  w.heading('Next')
  if (renewsOn) w.text(`Your services are paid until ${longDate(renewsOn)}.`)
  w.text('Visits from your posts are not measured yet, so none are shown.', { colour: MUTED })

  w.footers()
  return doc.save()
}
