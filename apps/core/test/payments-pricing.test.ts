import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  financialYear,
  gstOf,
  invoiceNumber,
  paise,
  PricingError,
  quote,
  type PricedService,
  type Selection,
} from '../src/payments/pricing.ts'
import { RazorpayProvider, StandInProvider } from '../src/payments/provider.ts'

const inr = (n: number) => BigInt(n) * 1_000_000n
const catalogue: PricedService[] = [
  { key: 'seo', name: 'SEO', priceInrMicros: inr(6000) },
  { key: 'geo', name: 'GEO', priceInrMicros: inr(5000) },
  { key: 'aeo', name: 'AEO', priceInrMicros: inr(4000) },
  { key: 'meta', name: 'Meta campaigns', priceInrMicros: inr(3500) },
  { key: 'linkedin', name: 'LinkedIn campaigns', priceInrMicros: inr(3500) },
  { key: 'x', name: 'X campaigns', priceInrMicros: null },
  { key: 'content', name: 'AI content', priceInrMicros: inr(6000) },
]
const base: Selection = {
  services: ['seo', 'geo'],
  platforms: [
    { key: 'meta', organic: true, paid: true },
    { key: 'linkedin', organic: true, paid: false },
  ],
  content: 'both',
  aiTools: ['canva'],
}

describe('pricing an order', () => {
  it('adds every chosen service, platform and the AI credit, then 18% tax, as the design shows', () => {
    const q = quote(base, catalogue, 18)
    expect(q.lines.map((l) => [l.serviceKey, l.label, l.amountInrMicros])).toEqual([
      ['seo', 'SEO', inr(6000)],
      ['geo', 'GEO', inr(5000)],
      ['meta', 'Meta campaigns', inr(3500)],
      ['linkedin', 'LinkedIn campaigns', inr(3500)],
      ['content', 'AI content credit', inr(6000)],
    ])
    expect(q.subtotalInrMicros).toBe(inr(24000))
    expect(q.gstInrMicros).toBe(inr(4320))
    expect(q.totalInrMicros).toBe(inr(28320))
    expect(paise(q.totalInrMicros)).toBe(2_832_000)
  })

  it('charges no credit when the customer uploads their own content', () => {
    const q = quote({ ...base, content: 'own', aiTools: [] }, catalogue, 18)
    expect(q.lines.some((l) => l.serviceKey === 'content')).toBe(false)
  })

  it('rounds tax to whole paise, half up', () => {
    // 1,000.005 rupees at 18% is 180.0009 rupees: 180.00 after rounding to paise
    expect(gstOf(1_000_005_000n, 18)).toBe(180_000_000n)
    // 33.33 rupees at 18% is 5.9994: 6.00
    expect(gstOf(33_330_000n, 18)).toBe(6_000_000n)
    expect(gstOf(0n, 18)).toBe(0n)
  })

  it('refuses an empty order, a platform with neither posts nor ads, a repeated choice and a service with no price', () => {
    const none: Selection = { services: [], platforms: [], content: 'own', aiTools: [] }
    expect(() => quote(none, catalogue, 18)).toThrowError(PricingError)
    expect(() =>
      quote({ ...base, platforms: [{ key: 'meta', organic: false, paid: false }] }, catalogue, 18),
    ).toThrowError(/posts, paid ads or both/)
    expect(() => quote({ ...base, services: ['seo', 'seo'] }, catalogue, 18)).toThrowError(/twice/)
    expect(() =>
      quote({ ...base, platforms: [{ key: 'x', organic: true, paid: false }] }, catalogue, 18),
    ).toThrowError(/no price/)
  })
})

describe('invoice numbers', () => {
  it('number by financial year, April to March', () => {
    expect(financialYear(new Date('2026-12-17T00:00:00Z'))).toBe('2026-27')
    // The year turns at midnight in India (18:30 UTC on 31 March), not at midnight UTC.
    expect(financialYear(new Date('2027-03-31T18:29:00Z'))).toBe('2026-27')
    expect(financialYear(new Date('2027-03-31T18:30:00Z'))).toBe('2027-28')
    expect(financialYear(new Date('2027-04-01T00:00:00Z'))).toBe('2027-28')
    expect(invoiceNumber('INV', '2026-27', 42)).toBe('INV/2627/000042')
    expect(invoiceNumber('INV', '2026-27', 1)).toBe('INV/2627/000001')
    expect(invoiceNumber('INV', '2099-00', 7)).toBe('INV/9900/000007')
  })

  it('stays within the 16 characters the GST rules allow, in letters, digits and slashes, up to serial 999999', () => {
    for (const n of [1, 9, 10, 99_999, 100_000, 999_999]) {
      const no = invoiceNumber('INV', '2026-27', n)
      expect(no.length, no).toBeLessThanOrEqual(16)
      expect(no).toMatch(/^[A-Za-z0-9/-]+$/)
    }
  })
})

describe('the payment providers', () => {
  const keys = {
    keyId: 'rzp_test_abcdefgh12',
    keySecret: 'key-secret-value',
    webhookSecret: 'hook-secret-value',
  }
  const razor = new RazorpayProvider(keys, async () => new Response('{}', { status: 200 }))

  it('accepts a payment signature made with the key secret over order id and payment id, and nothing else', () => {
    const sig = createHmac('sha256', keys.keySecret).update('order_1|pay_1').digest('hex')
    expect(razor.verifyPayment({ orderId: 'order_1', paymentId: 'pay_1', signature: sig })).toBe(true)
    expect(razor.verifyPayment({ orderId: 'order_1', paymentId: 'pay_2', signature: sig })).toBe(false)
    expect(razor.verifyPayment({ orderId: 'order_2', paymentId: 'pay_1', signature: sig })).toBe(false)
    expect(razor.verifyPayment({ orderId: 'order_1', paymentId: 'pay_1', signature: 'abc' })).toBe(false)
    const wrongKey = createHmac('sha256', 'other').update('order_1|pay_1').digest('hex')
    expect(razor.verifyPayment({ orderId: 'order_1', paymentId: 'pay_1', signature: wrongKey })).toBe(false)
  })

  it('accepts a webhook signed with the webhook secret over the exact bytes', () => {
    const body = Buffer.from('{"event":"payment.captured"}')
    const sig = createHmac('sha256', keys.webhookSecret).update(body).digest('hex')
    expect(razor.verifyWebhook(body, sig)).toBe(true)
    expect(razor.verifyWebhook(Buffer.from('{"event":"payment.captured" }'), sig)).toBe(false)
    // the key secret is not the webhook secret
    expect(razor.verifyWebhook(body, createHmac('sha256', keys.keySecret).update(body).digest('hex'))).toBe(
      false,
    )
  })

  it('opens an order with the key and amount in paise, and reads its id', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const p = new RazorpayProvider(keys, async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} })
      return new Response(JSON.stringify({ id: 'order_abc' }), { status: 200 })
    })
    expect(await p.createOrder({ amountPaise: 2_832_000, receipt: 'r1' })).toEqual({ id: 'order_abc' })
    expect(calls[0]?.url).toBe('https://api.razorpay.com/v1/orders')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      amount: 2_832_000,
      currency: 'INR',
      receipt: 'r1',
    })
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64')}`,
    )
  })

  it('reports a refused order as an error, without the keys in it', async () => {
    const p = new RazorpayProvider(keys, async () => new Response('{}', { status: 401 }))
    await expect(p.createOrder({ amountPaise: 100, receipt: 'r' })).rejects.toThrowError(/401/)
    await p.createOrder({ amountPaise: 100, receipt: 'r' }).catch((e: Error) => {
      expect(e.message).not.toContain(keys.keySecret)
    })
  })

  it('has a stand-in whose orders say so, and which proves nothing', async () => {
    const s = new StandInProvider()
    expect((await s.createOrder()).id).toMatch(/^order_standin_/)
    expect(s.verifyPayment()).toBe(false)
    expect(s.verifyWebhook()).toBe(false)
    expect(s.keyId).toBeNull()
  })
})
