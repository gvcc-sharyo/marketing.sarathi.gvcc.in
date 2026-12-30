import { api } from '../../api/client'
import { orderStatusReply, type orderCreatedReply } from '../../api/schemas'
import type { z } from 'zod'
import { payWithRazorpay } from './razorpay'

// The provider took the money and confirming it then failed (the connection, or a busy server). The provider's own
// message to the server marks the order paid, so the customer must not be told to pay again.
export class PaidNotConfirmed extends Error {}

export const PAID_NOT_CONFIRMED =
  'Your payment was received and is being confirmed. Do not pay again. If nothing has changed in an hour, use Help to reach us.'

// Takes the money for an order the server has opened, whichever kind it is, and has the server mark it paid. False
// when the customer closed the payment form: nothing was charged.
export async function takePayment(
  brandId: string,
  made: z.infer<typeof orderCreatedReply>,
  payer: { businessName: string; name: string; email: string },
): Promise<boolean> {
  if (made.provider === 'stand_in') {
    await api(orderStatusReply, 'POST', `/brands/${brandId}/orders/${made.orderId}/stand-in-pay`)
    return true
  }
  if (!made.keyId) throw new Error('The payment form has no key.')
  const done = await payWithRazorpay({
    keyId: made.keyId,
    amountPaise: made.amountPaise,
    providerOrderId: made.providerOrderId,
    businessName: payer.businessName,
    payerName: payer.name,
    payerEmail: payer.email,
  })
  if (done === null) return false
  try {
    await api(orderStatusReply, 'POST', `/brands/${brandId}/orders/${made.orderId}/confirm`, {
      paymentId: done.razorpay_payment_id,
      signature: done.razorpay_signature,
    })
  } catch (cause) {
    throw new PaidNotConfirmed(PAID_NOT_CONFIRMED, { cause })
  }
  return true
}
