// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TopUp } from '../src/screens/TopUp'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/spending/top-up',
}))

const razorpay = vi.fn()
vi.mock('../src/screens/order/razorpay', () => ({ payWithRazorpay: (input: unknown) => razorpay(input) }))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const info = (over: Record<string, unknown> = {}) => ({
  brandName: 'Greenleaf Organics',
  credit: {
    balanceInrMicros: '80000000',
    addedInrMicros: '1000000000',
    expires: { on: '2027-10-20', amountInrMicros: '80000000' },
    lowBelowInr: 200,
  },
  waiting: { count: 1, inrMicros: '450000000' },
  amountsInr: [1000, 3000, 6000],
  canTopUp: true,
  payments: 'stand_in',
  gstPercent: 18,
  sellerStateCode: '29',
  states: [
    { code: '27', name: 'Maharashtra' },
    { code: '29', name: 'Karnataka' },
  ],
  billing: { stateCode: '29', gstin: null, legalName: null, address: null, sez: false },
  ...over,
})
const open = async (over: Record<string, unknown> = {}, role: 'brand_admin' | 'viewer' = 'brand_admin') => {
  dom.replies.push({ status: 200, body: info(over) })
  await dom.mount(<TopUp brandId={brandId} />, sessionAs(role))
}
const tick = async (selector: string) => {
  act(() => dom.host.querySelector<HTMLInputElement>(selector)!.click())
  await dom.settle()
}

describe('the top up screen', () => {
  it('shows the credit left, what waits for a yes, the amounts and the total with GST', async () => {
    await open()
    const text = dom.text()
    expect(text).toContain('₹80 left')
    expect(text).toContain('1 waiting for your yes, ₹450')
    expect(text).toContain('₹1,000')
    expect(text).toContain('About 100 pictures')
    expect(text).toContain('₹6,000')
    expect(text).toContain('CGST 9%')
    expect(text).toContain('₹1,180')
    await tick('input[value="3000"]')
    expect(dom.text()).toContain('₹3,540')
  })

  it('pays only with the terms accepted, sending the amount and the invoice details last used', async () => {
    await open()
    expect(dom.button('Pay ₹1,180 (test payment)').disabled).toBe(true)
    await tick('#top-up-terms')
    dom.replies.push({
      status: 201,
      body: {
        orderId: 'o1',
        provider: 'stand_in',
        providerOrderId: 'standin_1',
        keyId: null,
        amountPaise: 118000,
        lines: [{ serviceKey: 'content', label: 'AI content credit', amountInrMicros: '1000000000' }],
        subtotalInrMicros: '1000000000',
        gstPercent: 18,
        gstInrMicros: '180000000',
        totalInrMicros: '1180000000',
      },
    })
    dom.replies.push({ status: 200, body: { status: 'paid' } })
    dom.replies.push({
      status: 200,
      body: info({ credit: { ...info().credit, balanceInrMicros: '1080000000' } }),
    })
    await dom.click('Pay ₹1,180 (test payment)')
    expect(dom.calls[1]).toMatchObject({
      method: 'POST',
      url: `/api/v1/brands/${brandId}/credit-orders`,
      body: { amountInr: 1000, acceptedTerms: true, billing: { stateCode: '29' } },
    })
    expect(dom.calls[2]!.url).toBe(`/api/v1/brands/${brandId}/orders/o1/stand-in-pay`)
    expect(dom.text()).toContain('₹1,000 added to your AI credit.')
    expect(dom.text()).toContain('₹1,080 left')
  })

  it('never says nothing was charged once the money has been taken, and does not offer to pay again', async () => {
    await open({ payments: 'razorpay' })
    await tick('#top-up-terms')
    razorpay.mockResolvedValue({
      razorpay_payment_id: 'pay_1',
      razorpay_order_id: 'order_R1',
      razorpay_signature: 'sig',
    })
    dom.replies.push(
      {
        status: 201,
        body: {
          orderId: 'o1',
          provider: 'razorpay',
          providerOrderId: 'order_R1',
          keyId: 'rzp_test_abcdefgh12',
          amountPaise: 118000,
          lines: [{ serviceKey: 'content', label: 'AI content credit', amountInrMicros: '1000000000' }],
          subtotalInrMicros: '1000000000',
          gstPercent: 18,
          gstInrMicros: '180000000',
          totalInrMicros: '1180000000',
        },
      },
      { status: 503, body: { error: { code: 'unavailable', message: 'Try again.' } } },
    )
    await dom.click('Pay ₹1,180')
    expect(dom.text()).toContain('Your payment was received')
    expect(dom.text()).toContain('Do not pay again')
    expect(dom.text()).not.toContain('Nothing was charged')
    expect(dom.host.querySelector('#top-up-terms')).toBeNull()
  })

  it('says what the month’s limit still allows, which a top up does not raise', async () => {
    await open({ monthLimit: { limitInr: 1000, leftInrMicros: '920000000' } })
    expect(dom.text()).toContain('Your monthly limit for AI is ₹1,000, with ₹920 left this month.')
    expect(dom.text()).toContain('Raising it is free')
  })

  it('says why the Pay button is not ready yet', async () => {
    await open({ billing: null })
    expect(dom.text()).toContain('Choose your state first.')
    expect(dom.text()).toContain('Tick the box to accept the terms first.')
    await tick('#top-up-terms')
    expect(dom.text()).not.toContain('Tick the box to accept the terms first.')
  })

  it('sends someone who has not ordered yet to order first', async () => {
    await open({ canTopUp: false, credit: null, billing: null })
    expect(dom.text()).toContain('Order a service first')
    expect(dom.host.querySelector('#top-up-terms')).toBeNull()
  })

  it('is for the person who manages the business only', async () => {
    await dom.mount(<TopUp brandId={brandId} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Only the person who manages this business can top up.')
    expect(dom.calls).toHaveLength(0)
  })
})
