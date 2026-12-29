// Razorpay's payment form, loaded only on the pay screen. The page's policy allows Razorpay's own addresses there and
// nowhere else (src/csp.ts). The form returns a payment id and a signature that the core checks.

interface RazorpayResponse {
  razorpay_payment_id: string
  razorpay_order_id: string
  razorpay_signature: string
}

interface RazorpayOptions {
  key: string
  amount: number
  currency: 'INR'
  order_id: string
  name: string
  description: string
  prefill?: { name?: string; email?: string }
  theme?: { color: string }
  handler: (response: RazorpayResponse) => void
  modal?: { ondismiss?: () => void }
}

interface RazorpayInstance {
  open(): void
  on(event: 'payment.failed', handler: (response: { error?: { description?: string } }) => void): void
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance
  }
}

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js'

export function loadRazorpay(): Promise<NonNullable<Window['Razorpay']>> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay)
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script')
    tag.src = SCRIPT
    tag.async = true
    tag.onload = () =>
      window.Razorpay ? resolve(window.Razorpay) : reject(new Error('Razorpay did not start.'))
    tag.onerror = () => reject(new Error('The payment form could not be loaded.'))
    document.head.append(tag)
  })
}

export interface PayInput {
  keyId: string
  amountPaise: number
  providerOrderId: string
  businessName: string
  payerName: string
  payerEmail: string
}

// Opens the form. Resolves with what Razorpay returns on success, or null if the person closed it without trying.
// Rejects with the bank's words if they closed it after a failed try.
export async function payWithRazorpay(input: PayInput): Promise<RazorpayResponse | null> {
  const Razorpay = await loadRazorpay()
  return new Promise((resolve, reject) => {
    // The window stays open after a failed try and offers another, so a failure ends nothing until it is closed.
    let failure: string | null = null
    const form = new Razorpay({
      key: input.keyId,
      amount: input.amountPaise,
      currency: 'INR',
      order_id: input.providerOrderId,
      name: 'Sarathi Marketing',
      description: input.businessName,
      prefill: { name: input.payerName, email: input.payerEmail },
      theme: { color: '#1268a6' },
      handler: (response) => resolve(response),
      modal: { ondismiss: () => (failure === null ? resolve(null) : reject(new Error(failure))) },
    })
    form.on('payment.failed', (response) => {
      failure = response.error?.description ?? 'The payment failed.'
    })
    form.open()
  })
}
