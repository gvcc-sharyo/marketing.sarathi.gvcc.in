import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'
import { winAnsiSafe, wrapText } from '../reports/pdf.ts'
import { halfRate } from './gst.ts'
import type { InvoiceData } from './invoice.ts'

// The GST tax invoice as a one-page PDF, drawn like the website report (pdf-lib, standard fonts, every string drawn
// and never interpreted). It names the seller (the company), never the product. The same invoice gives the same
// bytes: the dates in the file are the payment's. The standard fonts have no rupee sign, so amounts read "Rs.".
const PAGE_W = 595
const PAGE_H = 842
const MARGIN = 50
const RIGHT = PAGE_W - MARGIN
const WIDTH = RIGHT - MARGIN
const INK = rgb(0.1, 0.1, 0.12)
const MUTED = rgb(0.4, 0.4, 0.45)
const RULE = rgb(0.82, 0.82, 0.85)

const PAISE = 10_000n

// The endorsement CGST Rule 46 asks for on a supply to a Special Economic Zone made with the tax paid.
const SEZ_ENDORSEMENT =
  'SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS ON PAYMENT OF INTEGRATED TAX'

// Rs. 12,980.00: Indian grouping, always two decimals.
export function rupeesWithPaise(micros: bigint): string {
  const paise = micros / PAISE
  const whole = (paise / 100n).toString()
  const frac = (paise % 100n).toString().padStart(2, '0')
  const last3 = whole.slice(-3)
  const rest = whole.slice(0, -3)
  const grouped = rest === '' ? last3 : `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}`
  return `Rs. ${grouped}.${frac}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// The day in India (UTC+5:30) of a moment: "27 Dec 2026".
export function indiaDay(iso: string): string {
  const d = new Date(Date.parse(iso) + 330 * 60_000)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

// A calendar date as written on the invoice: "2026-12-27" becomes "27 Dec 2026".
const longDate = (ymd: string): string => {
  const [y, m, d] = ymd.split('-').map(Number)
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`
}

class Sheet {
  private y = PAGE_H - MARGIN
  private readonly page: PDFPage
  private readonly regular: PDFFont
  private readonly bold: PDFFont

  constructor(page: PDFPage, regular: PDFFont, bold: PDFFont) {
    this.page = page
    this.regular = regular
    this.bold = bold
  }

  font(bold?: boolean): PDFFont {
    return bold ? this.bold : this.regular
  }

  gap(h: number): void {
    this.y -= h
  }

  text(text: string, o: { size?: number; bold?: boolean; colour?: ReturnType<typeof rgb>; x?: number } = {}) {
    const size = o.size ?? 10
    const x = o.x ?? MARGIN
    for (const line of wrapText(text, this.font(o.bold), size, RIGHT - x)) {
      this.y -= size * 1.4
      this.page.drawText(line, { x, y: this.y, size, font: this.font(o.bold), color: o.colour ?? INK })
    }
  }

  rule(): void {
    this.y -= 6
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: RIGHT, y: this.y },
      thickness: 0.6,
      color: RULE,
    })
    this.y -= 4
  }

  // Cells side by side; a cell with `right` is aligned to its right edge. The row is as tall as its tallest cell.
  row(cells: Array<{ text: string; x: number; width: number; bold?: boolean; right?: boolean }>, size = 10) {
    const lead = size * 1.4
    const wrapped = cells.map((c) => wrapText(c.text, this.font(c.bold), size, c.width))
    const top = this.y
    cells.forEach((c, i) => {
      wrapped[i]!.forEach((line, n) => {
        const font = this.font(c.bold)
        const x = c.right ? c.x + c.width - font.widthOfTextAtSize(line, size) : c.x
        this.page.drawText(line, { x, y: top - lead * (n + 1), size, font, color: INK })
      })
    })
    this.y = top - Math.max(...wrapped.map((w) => w.length)) * lead - 4
  }

  // A label and an amount on the right, for the totals.
  total(label: string, amount: string, bold = false): void {
    this.row(
      [
        { text: label, x: MARGIN + 250, width: 150, bold },
        { text: amount, x: RIGHT - 100, width: 100, bold, right: true },
      ],
      bold ? 11 : 10,
    )
  }

  footer(text: string): void {
    this.page.drawText(winAnsiSafe(text), { x: MARGIN, y: 36, size: 9, font: this.regular, color: MUTED })
  }
}

const party = (s: Sheet, heading: string, p: InvoiceData['seller']) => {
  s.text(heading, { size: 9, colour: MUTED })
  s.text(p.name, { size: 11, bold: true })
  for (const line of p.addressLines) s.text(line)
  s.text(`State: ${p.stateName} (code ${p.stateCode})`)
  if (p.gstin) s.text(`GSTIN: ${p.gstin}`)
}

export async function renderInvoicePdf(inv: InvoiceData): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const when = new Date(inv.paidAt)
  doc.setTitle(winAnsiSafe(`Tax invoice ${inv.invoiceNo}`))
  doc.setAuthor(winAnsiSafe(inv.seller.name))
  doc.setCreator(winAnsiSafe(inv.seller.name))
  doc.setProducer(winAnsiSafe(inv.seller.name))
  doc.setCreationDate(when)
  doc.setModificationDate(when)
  const page = doc.addPage([PAGE_W, PAGE_H])
  const s = new Sheet(
    page,
    await doc.embedFont(StandardFonts.Helvetica),
    await doc.embedFont(StandardFonts.HelveticaBold),
  )

  s.text('TAX INVOICE', { size: 18, bold: true })
  s.text('Original for recipient', { size: 9, colour: MUTED })
  s.gap(8)
  party(s, 'From', inv.seller)
  s.gap(8)
  s.row([
    { text: `Invoice number: ${inv.invoiceNo}`, x: MARGIN, width: WIDTH / 2 - 10, bold: true },
    { text: `Invoice date: ${indiaDay(inv.paidAt)}`, x: MARGIN + WIDTH / 2, width: WIDTH / 2, bold: true },
  ])
  s.rule()
  party(s, 'Bill to', inv.customer)
  s.gap(6)
  s.text(`Place of supply: ${inv.customer.stateName} (code ${inv.customer.stateCode})`)
  s.text('Tax payable on reverse charge: No')
  if (inv.sez) s.text(SEZ_ENDORSEMENT, { bold: true })
  s.gap(10)

  // The lines, at the SAC the owner chose (R243): a month of service, except AI content credit (R277).
  const cols = {
    n: { x: MARGIN, width: 20 },
    what: { x: MARGIN + 24, width: 270 },
    sac: { x: MARGIN + 300, width: 55 },
    qty: { x: MARGIN + 360, width: 30 },
    value: { x: RIGHT - 100, width: 100 },
  }
  s.row([
    { text: '#', ...cols.n, bold: true },
    { text: 'Description of service', ...cols.what, bold: true },
    { text: 'SAC', ...cols.sac, bold: true },
    { text: 'Qty', ...cols.qty, bold: true, right: true },
    { text: 'Taxable value', ...cols.value, bold: true, right: true },
  ])
  s.rule()
  const period =
    inv.periodStart && inv.periodEnd ? `, ${longDate(inv.periodStart)} to ${longDate(inv.periodEnd)}` : ''
  inv.lines.forEach((l, i) => {
    s.row([
      { text: String(i + 1), ...cols.n },
      {
        text: l.credit ? `${l.label}: one-time, valid for 12 months` : `${l.label}: monthly service${period}`,
        ...cols.what,
      },
      { text: inv.sac, ...cols.sac },
      { text: '1', ...cols.qty, right: true },
      { text: rupeesWithPaise(l.amountInrMicros), ...cols.value, right: true },
    ])
  })
  s.rule()
  s.total('Total taxable value', rupeesWithPaise(inv.subtotalInrMicros))
  if (inv.tax.kind === 'cgst_sgst') {
    s.total(`CGST at ${halfRate(inv.gstPercent)}%`, rupeesWithPaise(inv.tax.cgstInrMicros))
    s.total(`SGST at ${halfRate(inv.gstPercent)}%`, rupeesWithPaise(inv.tax.sgstInrMicros))
  } else {
    s.total(`IGST at ${inv.gstPercent}%`, rupeesWithPaise(inv.tax.igstInrMicros))
  }
  s.total('Total', rupeesWithPaise(inv.totalInrMicros), true)
  s.rule()
  s.gap(6)
  s.text(
    `Paid online on ${indiaDay(inv.paidAt)}${inv.method ? ` (${inv.method})` : ''}. Payment reference: ${inv.paymentReference ?? 'not recorded'}.`,
  )
  s.text(
    'Advertising budgets are paid by the customer directly to the ad platforms and are not part of this invoice.',
    { colour: MUTED },
  )
  s.gap(10)
  s.text('This is a computer generated invoice.', { colour: MUTED })
  s.footer(`${inv.seller.name} - ${inv.invoiceNo}`)
  return doc.save()
}
