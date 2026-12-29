// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { payWithRazorpay } from '../src/screens/order/razorpay'

// Razorpay's own window stays open after a failed try and lets the person try again, so one failure is not the end.
type Options = { handler: (r: unknown) => void; modal?: { ondismiss?: () => void } }
let options: Options
let failed: (r: { error?: { description?: string } }) => void

class FakeForm {
  constructor(given: Options) {
    options = given
  }
  open() {}
  on(_event: string, handler: typeof failed) {
    failed = handler
  }
}

const input = {
  keyId: 'rzp_test_abcdefgh12',
  amountPaise: 708_000,
  providerOrderId: 'order_R1',
  businessName: 'Example Traders',
  payerName: 'Example Person',
  payerEmail: 'person@example.com',
}
const success = { razorpay_payment_id: 'pay_2', razorpay_order_id: 'order_R1', razorpay_signature: 'sig' }

const start = () => {
  window.Razorpay = FakeForm as never
  return payWithRazorpay(input)
}

afterEach(() => {
  delete window.Razorpay
})

describe('the payment window', () => {
  it('keeps a success that comes after a failed try in the same window', async () => {
    const paying = start()
    await Promise.resolve()
    failed({ error: { description: 'The bank declined it.' } })
    options.handler(success)
    await expect(paying).resolves.toEqual(success)
  })

  it('gives the bank’s reason once the person closes the window after a failed try', async () => {
    const paying = start()
    await Promise.resolve()
    failed({ error: { description: 'The bank declined it.' } })
    options.modal!.ondismiss!()
    await expect(paying).rejects.toThrow('The bank declined it.')
  })

  it('says nothing went wrong when the window is closed without a try', async () => {
    const paying = start()
    await Promise.resolve()
    options.modal!.ondismiss!()
    await expect(paying).resolves.toBeNull()
  })
})
