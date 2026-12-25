import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// The payment provider, as the checkout needs it. Razorpay is the real one; the stand-in is for a test site that has
// no keys yet and is refused on any other address (see config.ts).
export interface PaymentProvider {
  readonly mode: 'razorpay' | 'stand_in'
  // The public key the browser's payment form needs (never the secret). Null for the stand-in.
  readonly keyId: string | null
  createOrder(input: { amountPaise: number; receipt: string }): Promise<{ id: string }>
  // The signature the form returns after a payment: proof that this payment settled this order.
  verifyPayment(input: { orderId: string; paymentId: string; signature: string }): boolean
  // The signature on a webhook call, over the exact bytes received.
  verifyWebhook(rawBody: Buffer, signature: string): boolean
}

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8')
  const y = Buffer.from(b, 'utf8')
  return x.length === y.length && timingSafeEqual(x, y)
}

export interface RazorpayKeys {
  keyId: string
  keySecret: string
  webhookSecret: string
}

export class RazorpayProvider implements PaymentProvider {
  readonly mode = 'razorpay' as const
  readonly keyId: string
  private readonly keys: RazorpayKeys
  private readonly fetcher: typeof fetch

  constructor(keys: RazorpayKeys, fetcher: typeof fetch = fetch) {
    this.keys = keys
    this.keyId = keys.keyId
    this.fetcher = fetcher
  }

  async createOrder(input: { amountPaise: number; receipt: string }): Promise<{ id: string }> {
    const auth = Buffer.from(`${this.keys.keyId}:${this.keys.keySecret}`).toString('base64')
    const res = await this.fetcher('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' },
      body: JSON.stringify({ amount: input.amountPaise, currency: 'INR', receipt: input.receipt }),
    })
    if (!res.ok) throw new Error(`razorpay order refused: ${res.status}`)
    const json = (await res.json()) as { id?: unknown }
    if (typeof json.id !== 'string') throw new Error('razorpay order reply has no id')
    return { id: json.id }
  }

  verifyPayment(input: { orderId: string; paymentId: string; signature: string }): boolean {
    const expected = createHmac('sha256', this.keys.keySecret)
      .update(`${input.orderId}|${input.paymentId}`)
      .digest('hex')
    return sameHex(expected, input.signature)
  }

  verifyWebhook(rawBody: Buffer, signature: string): boolean {
    const expected = createHmac('sha256', this.keys.webhookSecret).update(rawBody).digest('hex')
    return sameHex(expected, signature)
  }
}

// Orders that are never sent anywhere; paid by the checkout's own test button, which the core offers only for this
// provider. Nothing here can be mistaken for a real payment: the ids say so.
export class StandInProvider implements PaymentProvider {
  readonly mode = 'stand_in' as const
  readonly keyId = null

  async createOrder(): Promise<{ id: string }> {
    return { id: `order_standin_${randomBytes(9).toString('hex')}` }
  }
  verifyPayment(): boolean {
    return false
  }
  verifyWebhook(): boolean {
    return false
  }
}
