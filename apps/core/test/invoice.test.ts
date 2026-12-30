import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, PDFRef } from 'pdf-lib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { deliverPending } from '../src/notify/notifications.ts'
import { DoubleMailer, ManualClock } from '../src/notify/doubles.ts'
import type { InvoiceData } from '../src/payments/invoice.ts'
import { indiaDay, renderInvoicePdf, rupeesWithPaise } from '../src/payments/invoice-pdf.ts'
import { StandInProvider } from '../src/payments/provider.ts'
import { NOW, api, cast, type Cast } from './reads-support.ts'
import { createStack, type Stack } from './support.ts'

// GST tax invoices (owner ruling R243): made from what was stored when the order was paid. Every name, GSTIN and
// address here is made up.
const SELLER = {
  legalName: 'Example Seller Private Limited',
  addressLines: ['1 Test Road', 'Test Town 560000'],
}
const SELLER_GSTIN = '29AAAAA0000A1ZY'

// Every string drawn on the page, in order (as the report PDF test reads them).
async function textOf(bytes: Uint8Array): Promise<string> {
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
  return text
}

const selection = { services: ['seo', 'geo'], platforms: [], content: 'own', aiTools: [] }

describe('the invoice document', () => {
  const data = (over: Partial<InvoiceData> = {}): InvoiceData => ({
    invoiceNo: 'INV/2627/000001',
    paidAt: '2026-12-27T20:00:00.000Z',
    periodStart: '2026-12-28',
    periodEnd: '2027-01-27',
    seller: {
      name: SELLER.legalName,
      addressLines: SELLER.addressLines,
      gstin: SELLER_GSTIN,
      stateCode: '29',
      stateName: 'Karnataka',
    },
    customer: {
      name: 'Example Buyer LLP',
      addressLines: ['9 Sample Street'],
      gstin: '27BBBBB1111B1ZN',
      stateCode: '27',
      stateName: 'Maharashtra',
    },
    sac: '998361',
    gstPercent: 18,
    lines: [
      { label: 'SEO', amountInrMicros: 6_000_000_000n },
      { label: 'GEO', amountInrMicros: 5_000_000_000n },
    ],
    subtotalInrMicros: 11_000_000_000n,
    gstInrMicros: 1_980_000_000n,
    totalInrMicros: 12_980_000_000n,
    tax: { kind: 'igst', cgstInrMicros: 0n, sgstInrMicros: 0n, igstInrMicros: 1_980_000_000n },
    sez: false,
    paymentReference: 'pay_test123',
    method: 'upi',
    ...over,
  })

  it('shows what CGST Rule 46 asks for, with IGST for another state', async () => {
    const text = await textOf(await renderInvoicePdf(data()))
    for (const want of [
      'TAX INVOICE',
      'Example Seller Private Limited',
      '1 Test Road',
      'Test Town 560000',
      `GSTIN: ${SELLER_GSTIN}`,
      'State: Karnataka (code 29)',
      'Invoice number: INV/2627/000001',
      // 20:00 UTC on 27 December is 28 December in India
      'Invoice date: 28 Dec 2026',
      'Example Buyer LLP',
      '9 Sample Street',
      'GSTIN: 27BBBBB1111B1ZN',
      'Place of supply: Maharashtra (code 27)',
      'Tax payable on reverse charge: No',
      'SEO: monthly service, 28 Dec 2026 to 27 Jan 2027',
      '998361',
      'Rs. 6,000.00',
      'Total taxable value',
      'Rs. 11,000.00',
      'IGST at 18%',
      'Rs. 1,980.00',
      'Rs. 12,980.00',
      'Payment reference: pay_test123',
      'This is a computer generated invoice.',
    ]) {
      expect(text, want).toContain(want)
    }
    expect(text).not.toContain('CGST')
    expect(text).not.toMatch(/Sarathi/i)
    expect(text).not.toMatch(/IRN|e-invoice/i)
  })

  it('calls AI content credit what it is, a one-time purchase, not a month of service', async () => {
    const text = (
      await textOf(
        await renderInvoicePdf(
          data({
            lines: [
              { label: 'SEO', amountInrMicros: 6_000_000_000n },
              { label: 'AI content credit', amountInrMicros: 1_000_000_000n, credit: true },
            ],
          }),
        ),
      )
    ).replace(/\s+/g, ' ')
    expect(text).toContain('SEO: monthly service')
    expect(text).toContain('AI content credit: one-time, valid for 12 months')
    expect(text).not.toContain('AI content credit: monthly')
  })

  it('shows CGST and SGST at half the rate each in the seller’s state, and no GSTIN line when none was given', async () => {
    const text = await textOf(
      await renderInvoicePdf(
        data({
          customer: {
            name: 'Example Buyer',
            addressLines: [],
            gstin: null,
            stateCode: '29',
            stateName: 'Karnataka',
          },
          tax: {
            kind: 'cgst_sgst',
            cgstInrMicros: 990_000_000n,
            sgstInrMicros: 990_000_000n,
            igstInrMicros: 0n,
          },
        }),
      ),
    )
    expect(text).toContain('CGST at 9%')
    expect(text).toContain('SGST at 9%')
    expect(text).toContain('Rs. 990.00')
    expect(text).toContain('Place of supply: Karnataka (code 29)')
    expect(text).not.toContain('IGST')
    expect(text.match(/GSTIN:/g)).toHaveLength(1)
  })

  it('carries the endorsement CGST Rule 46 asks for on a supply to a SEZ, and only then', async () => {
    const words = 'SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS ON PAYMENT OF INTEGRATED TAX'
    const zone = (await textOf(await renderInvoicePdf(data({ sez: true })))).replace(/\s+/g, ' ')
    expect(zone).toContain(words)
    const usual = (await textOf(await renderInvoicePdf(data()))).replace(/\s+/g, ' ')
    expect(usual).not.toContain('SEZ')
  })

  it('renders the same invoice to the same bytes, dated by the payment', async () => {
    const a = await renderInvoicePdf(data())
    const b = await renderInvoicePdf(data())
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
    const doc = await PDFDocument.load(a, { updateMetadata: false })
    expect(doc.getCreationDate()?.toISOString()).toBe('2026-12-27T20:00:00.000Z')
    expect(doc.getPageCount()).toBe(1)
  })

  it('writes amounts with paise and Indian grouping, and dates in India time', () => {
    expect(rupeesWithPaise(0n)).toBe('Rs. 0.00')
    expect(rupeesWithPaise(10_000n)).toBe('Rs. 0.01')
    expect(rupeesWithPaise(1_234_567_890_000n)).toBe('Rs. 12,34,567.89')
    expect(indiaDay('2027-03-31T18:29:00.000Z')).toBe('31 Mar 2027')
    expect(indiaDay('2027-03-31T18:30:00.000Z')).toBe('1 Apr 2027')
  })
})

describe('tax invoices through checkout', () => {
  let stack: Stack
  let c: Cast
  // A second business, for the tests that need services not yet bought.
  let d: Cast
  let clockAt = NOW
  beforeAll(async () => {
    stack = await createStack({
      realAudit: true,
      payments: new StandInProvider(),
      clock: { now: () => clockAt },
      seller: SELLER,
    })
    await stack.db.admin.query(`update app.platform_setting set value = $1 where key = 'gstin'`, [
      SELLER_GSTIN,
    ])
    c = await cast(stack, 'iv')
    await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c.brandId])
    d = await cast(stack, 'iw')
    await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [d.brandId])
  })
  afterAll(async () => stack?.close())

  const order = (who: Cast['admin'], brandId: string, billing: object, services = ['seo']) =>
    who.request('POST', api(brandId, '/orders'), {
      body: { selection: { ...selection, services }, acceptedTerms: true, billing },
    })
  const pay = async (who: Cast['admin'], brandId: string, billing: object, services?: string[]) => {
    const made = await order(who, brandId, billing, services)
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    const paid = await who.request('POST', api(brandId, `/orders/${made.json.orderId}/stand-in-pay`))
    expect(paid.json.status).toBe('paid')
    return made.json.orderId as string
  }

  it('tells the pay screen the seller’s state and the list of states', async () => {
    const shop = (await c.admin.request('GET', api(c.brandId, '/shop'))).json
    expect(shop.sellerStateCode).toBe('29')
    expect(shop.states).toHaveLength(36)
    expect(shop.states).toContainEqual({ code: '27', name: 'Maharashtra' })
  })

  it('refuses a GSTIN in the wrong form or of another state, and an unknown state, in plain words', async () => {
    const bad = await order(c.admin, c.brandId, { stateCode: '27', gstin: '27BBBBB1111' })
    expect(bad.status).toBe(422)
    expect(bad.json.error.code).toBe('bad_gstin')
    expect(bad.json.error.message).toMatch(/15 letters and digits/)
    const other = await order(c.admin, c.brandId, { stateCode: '27', gstin: '29BBBBB1111B1ZJ' })
    expect(other.status).toBe(422)
    expect(other.json.error.code).toBe('gstin_other_state')
    expect(other.json.error.message).toContain('Karnataka')
    const unknown = await order(c.admin, c.brandId, { stateCode: '99' })
    expect(unknown.status).toBe(422)
    expect(unknown.json.error.code).toBe('unknown_state')
  })

  let sameState = ''
  it('splits the tax into CGST and SGST for a customer in the seller’s state, and makes the PDF', async () => {
    sameState = await pay(c.admin, c.brandId, {
      stateCode: '29',
      gstin: '29bbbbb1111b1zj',
      legalName: 'Example Buyer LLP',
      address: '9 Sample Street',
    })
    const view = (await c.admin.request('GET', api(c.brandId, `/orders/${sameState}`))).json
    expect(view.invoiceNo).toMatch(/^INV\/2627\/\d{6}$/)
    expect(view.billing).toEqual({
      state: { code: '29', name: 'Karnataka' },
      gstin: '29BBBBB1111B1ZJ',
      legalName: 'Example Buyer LLP',
      address: '9 Sample Street',
      sez: false,
    })
    expect(view.tax).toEqual({
      kind: 'cgst_sgst',
      cgstInrMicros: '540000000',
      sgstInrMicros: '540000000',
      igstInrMicros: '0',
    })
    expect(view.invoiceStatus).toBe('ready')
    const pdf = await c.admin.request('GET', api(c.brandId, `/orders/${sameState}/invoice`))
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
    expect(pdf.headers.get('content-disposition')).toMatch(
      /^attachment; filename="invoice-INV-2627-\d{6}\.pdf"$/,
    )
    expect(pdf.headers.get('cache-control')).toBe('private, no-store')
    const text = await textOf(pdf.bytes)
    expect(text).toContain(`Invoice number: ${view.invoiceNo}`)
    expect(text).toContain('Example Buyer LLP')
    expect(text).toContain('CGST at 9%')
    expect(text).toContain('Rs. 540.00')
    expect(text.replace(/\s+/g, ' ')).toContain('Payment reference: pay_standin_')
  })

  it('uses IGST for a customer in another state, and names the business when no legal name is given', async () => {
    const id = await pay(c.admin, c.brandId, { stateCode: '27' }, ['geo'])
    const view = (await c.admin.request('GET', api(c.brandId, `/orders/${id}`))).json
    expect(view.tax).toMatchObject({ kind: 'igst', cgstInrMicros: '0', igstInrMicros: '900000000' })
    const text = await textOf((await c.admin.request('GET', api(c.brandId, `/orders/${id}/invoice`))).bytes)
    expect(text).toContain('IGST at 18%')
    expect(text).toContain('Place of supply: Maharashtra (code 27)')
    expect(text).toContain('brand-iv')
  })

  it('gives the invoice to the platform owner, and never to another business, a viewer or an approver', async () => {
    const path = api(c.brandId, `/orders/${sameState}/invoice`)
    expect((await c.owner.request('GET', path)).status).toBe(200)
    expect((await c.stranger.request('GET', path)).status).toBe(404)
    expect((await c.viewer.request('GET', path)).status).toBe(403)
    expect((await c.approver.request('GET', path)).status).toBe(403)
    expect((await c.stranger.request('GET', api(c.brandId, '/invoices'))).status).toBe(404)
  })

  it('dates the service from the day in India, as the invoice date is', async () => {
    // 20:30 UTC on 20 October is 02:00 on 21 October in India.
    clockAt = new Date('2026-10-20T20:30:00Z')
    try {
      const id = await pay(d.admin, d.brandId, { stateCode: '29' }, ['seo'])
      const view = (await d.admin.request('GET', api(d.brandId, `/orders/${id}`))).json
      expect(view.periodStart).toBe('2026-10-21')
      expect(view.periodEnd).toBe('2026-11-20')
    } finally {
      clockAt = NOW
    }
  })

  it('keeps the seller and the buyer as they were when the invoice was made', async () => {
    const id = await pay(d.admin, d.brandId, { stateCode: '29' }, ['geo'])
    const stored = await stack.db.admin.query(
      `select o.seller_name, o.seller_address, o.invoice_name, b.name
         from app.checkout_order o join app.brand b on b.id = o.brand_id where o.id = $1`,
      [id],
    )
    const was = stored.rows[0]
    expect(was.seller_name).toBe(SELLER.legalName)
    expect(was.seller_address).toBe(SELLER.addressLines.join('\n'))
    expect(was.invoice_name).toBe(was.name)
    // The company moves and the business is renamed: an issued invoice stays as it was.
    await stack.db.admin.query(
      `update app.checkout_order set seller_name = 'Former Seller Name' where id = $1`,
      [id],
    )
    await stack.db.admin.query(`update app.brand set name = 'Renamed Business' where id = $1`, [d.brandId])
    try {
      const pdf = await d.admin.request('GET', api(d.brandId, `/orders/${id}/invoice`))
      const text = await textOf(pdf.bytes)
      expect(text).toContain('Former Seller Name')
      expect(text).toContain(was.name)
      expect(text).not.toContain('Renamed Business')
    } finally {
      await stack.db.admin.query('update app.brand set name = $2 where id = $1', [d.brandId, was.name])
    }
  })

  it('asks for an invoice name in English letters when the business name cannot be printed', async () => {
    const { rows } = await stack.db.admin.query('select name from app.brand where id = $1', [d.brandId])
    await stack.db.admin.query(`update app.brand set name = 'शर्मा ट्रेडर्स' where id = $1`, [d.brandId])
    try {
      const refused = await order(d.admin, d.brandId, { stateCode: '29' }, ['aeo'])
      expect(refused.status).toBe(422)
      expect(refused.json.error.code).toBe('name_needed')
      expect(
        (await order(d.admin, d.brandId, { stateCode: '29', legalName: 'Sharma Traders' }, ['aeo'])).status,
      ).toBe(201)
    } finally {
      await stack.db.admin.query('update app.brand set name = $2 where id = $1', [d.brandId, rows[0].name])
    }
  })

  it('has no invoice for an order that is not paid', async () => {
    const made = await order(c.admin, c.brandId, { stateCode: '29' }, ['aeo'])
    expect(
      (await c.admin.request('GET', api(c.brandId, `/orders/${made.json.orderId}/invoice`))).status,
    ).toBe(404)
  })

  it('asks for the state on an order paid before checkout asked for it, once, then makes the invoice', async () => {
    // An older order: paid, numbered, with no state on file.
    const old = await stack.db.admin.query(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at, invoice_no)
       values ($1, 'paid', '{}', 4000000000, 18, 720000000, 4720000000, 'stand_in', 'order_old_iv', $2,
               '2026-12-01T10:00:00Z', 'INV/2026-27/0099') returning id`,
      [c.brandId, c.adminId],
    )
    const oldId = old.rows[0].id as string
    const list = (await c.admin.request('GET', api(c.brandId, '/invoices'))).json
    expect(list.states).toHaveLength(36)
    expect(list.items.find((i: { orderId: string }) => i.orderId === oldId)).toMatchObject({
      invoiceNo: 'INV/2026-27/0099',
      totalInrMicros: '4720000000',
      status: 'needs_state',
    })
    expect(list.items.find((i: { orderId: string }) => i.orderId === sameState).status).toBe('ready')
    const refused = await c.admin.request('GET', api(c.brandId, `/orders/${oldId}/invoice`))
    expect(refused.status).toBe(409)
    expect(refused.json.error).toEqual({
      code: 'state_needed',
      message: 'Add your state to get this invoice.',
    })
    const wrong = await c.admin.request('POST', api(c.brandId, `/orders/${oldId}/billing`), {
      body: { stateCode: '29', gstin: '27BBBBB1111B1ZN' },
    })
    expect(wrong.status).toBe(422)
    const added = await c.admin.request('POST', api(c.brandId, `/orders/${oldId}/billing`), {
      body: { stateCode: '07' },
    })
    expect(added.status).toBe(200)
    const pdf = await c.admin.request('GET', api(c.brandId, `/orders/${oldId}/invoice`))
    expect(pdf.status).toBe(200)
    expect(await textOf(pdf.bytes)).toContain('Place of supply: Delhi (code 07)')
    const again = await c.admin.request('POST', api(c.brandId, `/orders/${oldId}/billing`), {
      body: { stateCode: '29' },
    })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('billing_set')
    // another business cannot give details for it
    expect(
      (
        await c.stranger.request('POST', api(c.brandId, `/orders/${oldId}/billing`), {
          body: { stateCode: '29' },
        })
      ).status,
    ).toBe(404)
    const audited = await stack.db.admin.query(
      `select count(*)::int as n from audit.log where chain_key = $1 and action = 'order.billing_added'`,
      [c.brandId],
    )
    expect(audited.rows[0].n).toBe(1)
  })

  let zoneOrder = ''
  it('charges a SEZ unit in the seller’s state IGST, and says so on the invoice', async () => {
    const zone = {
      stateCode: '29',
      gstin: '29CCCCC2222C1Z4',
      legalName: 'Example Zone Unit',
      address: '1 Zone Road',
      sez: true,
    }
    const bare = await order(d.admin, d.brandId, { stateCode: '29', sez: true }, ['seo'])
    expect(bare.status).toBe(422)
    expect(bare.json.error.code).toBe('sez_needs_gstin')
    const id = await pay(d.admin, d.brandId, zone, ['aeo'])
    zoneOrder = id
    const view = (await d.admin.request('GET', api(d.brandId, `/orders/${id}`))).json
    expect(view.billing.sez).toBe(true)
    expect(view.tax).toMatchObject({ kind: 'igst', cgstInrMicros: '0', sgstInrMicros: '0' })
    expect(view.tax.igstInrMicros).toBe(view.gstInrMicros)
    const text = await textOf((await d.admin.request('GET', api(d.brandId, `/orders/${id}/invoice`))).bytes)
    expect(text).toContain('IGST at 18%')
    expect(text).not.toContain('CGST')
    expect(text.replace(/\s+/g, ' ')).toContain(
      'SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS ON PAYMENT OF INTEGRATED TAX',
    )
  })

  it('charges IGST when a SEZ unit gives its details for an older order', async () => {
    const old = await stack.db.admin.query(
      `insert into app.checkout_order (brand_id, state, selection, subtotal_inr_micros, gst_percent, gst_inr_micros,
         total_inr_micros, provider, provider_order_id, created_by, paid_at, invoice_no)
       values ($1, 'paid', '{}', 4000000000, 18, 720000000, 4720000000, 'stand_in', 'order_old_sez', $2,
               '2026-12-01T10:00:00Z', 'INV/2026-27/0100') returning id`,
      [d.brandId, d.adminId],
    )
    const oldId = old.rows[0].id as string
    const added = await d.admin.request('POST', api(d.brandId, `/orders/${oldId}/billing`), {
      body: {
        stateCode: '29',
        gstin: '29CCCCC2222C1Z4',
        legalName: 'Example Zone Unit',
        address: '1 Zone Road',
        sez: true,
      },
    })
    expect(added.status).toBe(200)
    const view = (await d.admin.request('GET', api(d.brandId, `/orders/${oldId}`))).json
    expect(view.tax).toMatchObject({ kind: 'igst', igstInrMicros: '720000000' })
  })

  it('puts the invoice number and the tax split in words in the receipt email', async () => {
    const mailer = new DoubleMailer()
    await deliverPending(
      stack.appPool,
      {
        pool: stack.appPool,
        mailer,
        clock: new ManualClock(new Date()),
        audit: stack.audit,
      },
      50,
    )
    const receipts = mailer.sent.filter((m) => m.subject.includes('payment received'))
    expect(receipts.length).toBeGreaterThanOrEqual(2)
    const view = (await c.admin.request('GET', api(c.brandId, `/orders/${sameState}`))).json
    const mine = receipts.find((m) => m.text.includes(view.invoiceNo))
    expect(mine?.text).toContain(
      'You paid Rs. 7,080.00, which includes CGST at 9%, Rs. 540.00, and SGST at 9%, Rs. 540.00.',
    )
    expect(receipts.some((m) => m.text.includes('IGST at 18%, Rs. 900.00'))).toBe(true)
    const zoneView = (await d.admin.request('GET', api(d.brandId, `/orders/${zoneOrder}`))).json
    const zone = receipts.find((m) => m.text.includes(zoneView.invoiceNo))
    expect(zone?.text).toContain('IGST at 18%')
    expect(zone?.text).not.toContain('CGST')
  })
})

describe('tax invoices before the seller details are set', () => {
  it('still takes the order and the payment, and says the invoice is being set up', async () => {
    const stack = await createStack({
      realAudit: true,
      payments: new StandInProvider(),
      clock: { now: () => NOW },
    })
    try {
      await stack.db.admin.query(`update app.platform_setting set value = $1 where key = 'gstin'`, [
        SELLER_GSTIN,
      ])
      const c = await cast(stack, 'ns')
      await stack.db.admin.query('update app.brand set self_serve = true where id = $1', [c.brandId])
      const made = await c.admin.request('POST', api(c.brandId, '/orders'), {
        body: { selection, acceptedTerms: true, billing: { stateCode: '29' } },
      })
      expect(made.status).toBe(201)
      const paid = await c.admin.request('POST', api(c.brandId, `/orders/${made.json.orderId}/stand-in-pay`))
      expect(paid.json.status).toBe('paid')
      const view = (await c.admin.request('GET', api(c.brandId, `/orders/${made.json.orderId}`))).json
      expect(view.invoiceStatus).toBe('being_set_up')
      const res = await c.admin.request('GET', api(c.brandId, `/orders/${made.json.orderId}/invoice`))
      expect(res.status).toBe(409)
      expect(res.json.error).toEqual({
        code: 'invoice_not_set_up',
        message: 'Invoice details are being set up.',
      })
      expect(stack.logs.join('\n')).toContain('invoice_not_set_up')
      const list = (await c.admin.request('GET', api(c.brandId, '/invoices'))).json
      expect(list.items[0].status).toBe('being_set_up')
    } finally {
      await stack.close()
    }
  })
})
