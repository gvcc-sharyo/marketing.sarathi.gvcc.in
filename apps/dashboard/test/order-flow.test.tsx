// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Checkout } from '../src/screens/order/Checkout'
import { ContentSource } from '../src/screens/order/ContentSource'
import { emptyDraft, estimate, selectionOf } from '../src/screens/order/order-draft'
import { Platforms } from '../src/screens/order/Platforms'
import { Shop } from '../src/screens/order/Shop'
import { Starting } from '../src/screens/order/Starting'
import { Welcome } from '../src/screens/order/Welcome'
import { Dom, brandId, sessionAs } from './dom-support'

const pushed: string[] = []
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (to: string) => pushed.push(to), replace: () => {} }),
  usePathname: () => '/b/x/order',
}))
const signedOut = vi.fn(() => Promise.resolve())
vi.mock('../src/api/auth', async (original) => ({
  ...(await original<typeof import('../src/api/auth')>()),
  signOut: () => signedOut(),
}))
const razorpay = vi.fn()
vi.mock('../src/screens/order/razorpay', () => ({ payWithRazorpay: (input: unknown) => razorpay(input) }))

const dom = new Dom()
beforeEach(() => {
  pushed.length = 0
  razorpay.mockReset()
  signedOut.mockClear()
  window.sessionStorage.clear()
  dom.start()
})
afterEach(() => dom.stop())

const inr = (n: number) => String(n * 1_000_000)
const shopReply = (over: Record<string, unknown> = {}) => ({
  brandName: 'Greenleaf Organics',
  siteUrl: 'https://greenleaf.example',
  running: [],
  selfServe: true,
  paidAds: true,
  gstPercent: 18,
  sellerStateCode: '29',
  states: [
    { code: '27', name: 'Maharashtra' },
    { code: '29', name: 'Karnataka' },
  ],
  payments: 'stand_in',
  services: [
    { key: 'seo', name: 'SEO', plain: 'p', priceInrMicros: inr(6000), bought: false },
    { key: 'geo', name: 'GEO', plain: 'p', priceInrMicros: inr(5000), bought: false },
    { key: 'aeo', name: 'AEO', plain: 'p', priceInrMicros: inr(4000), bought: true },
    { key: 'meta', name: 'Meta campaigns', plain: 'p', priceInrMicros: inr(3500), bought: false },
    { key: 'google', name: 'Google campaigns', plain: 'p', priceInrMicros: inr(3500), bought: false },
    { key: 'linkedin', name: 'LinkedIn campaigns', plain: 'p', priceInrMicros: inr(3500), bought: false },
    { key: 'x', name: 'X campaigns', plain: 'p', priceInrMicros: null, bought: false },
    { key: 'content', name: 'AI content', plain: 'p', priceInrMicros: inr(6000), bought: false },
  ],
  ...over,
})
const saved = () => JSON.parse(window.sessionStorage.getItem(`order-draft:${brandId}`) ?? '{}')
const box = (label: RegExp) =>
  [...dom.host.querySelectorAll<HTMLInputElement>('label')]
    .find((l) => label.test(l.textContent ?? ''))
    ?.querySelector('input') as HTMLInputElement
const tick = async (input: HTMLInputElement) => {
  act(() => input.click())
  await dom.settle()
}

const metaRunning = () =>
  shopReply({
    running: [{ key: 'meta', organic: true, paid: false, adCapInr: 0 }],
    services: shopReply().services.map((x) => (x.key === 'meta' ? { ...x, bought: true } : x)),
  })

describe('the sums of an order', () => {
  it('match the server: services, platforms when campaigns are on, AI credit when AI makes content, then tax', () => {
    const shop = shopReply().services
    const draft = {
      ...emptyDraft(),
      services: ['seo', 'geo'] as ('seo' | 'geo')[],
      campaigns: true,
      platforms: [
        { key: 'meta' as const, organic: true, paid: true, adCapInr: 20000 },
        { key: 'linkedin' as const, organic: true, paid: false, adCapInr: 0 },
      ],
      content: 'both' as const,
    }
    const e = estimate(draft, shop, 18)
    expect(e.subtotal).toBe(24_000_000_000n)
    expect(e.gst).toBe(4_320_000_000n)
    expect(e.total).toBe(28_320_000_000n)
    // campaigns off: the platforms are left out of the price and of what is sent
    const off = { ...draft, campaigns: false }
    expect(estimate(off, shop, 18).subtotal).toBe(17_000_000_000n)
    expect(selectionOf(off).platforms).toEqual([])
    // own content: no credit, no AI settings sent
    const own = { ...draft, content: 'own' as const }
    expect(estimate(own, shop, 18).lines.some((l) => l.key === 'content')).toBe(false)
    expect(selectionOf(own)).not.toHaveProperty('aiCapInr')
    expect(selectionOf(draft).platforms[0]).toEqual({
      key: 'meta',
      organic: true,
      paid: true,
      adCapInr: 20000,
    })
    expect(selectionOf(draft).platforms[1]).toEqual({ key: 'linkedin', organic: true, paid: false })
  })
})

describe('the shop', () => {
  it('starts empty, moves the total as services are chosen, and keeps a service already running out of reach', async () => {
    dom.replies.push({ status: 200, body: shopReply() })
    await dom.mount(<Shop brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Nothing chosen yet.')
    expect(dom.button('Continue to payment').disabled).toBe(true)
    expect(box(/AEO/).disabled).toBe(true)
    expect(dom.text()).toContain('Already running')
    await tick(box(/SEO: show up/))
    await tick(box(/GEO: be named/))
    expect(dom.text()).toContain('₹6,000')
    expect(dom.text()).toContain('₹5,000')
    expect(dom.text()).toContain('₹1,980')
    expect(dom.text()).toContain('₹12,980')
    expect(dom.button('Continue to payment').disabled).toBe(false)
    expect(saved().services).toEqual(['seo', 'geo'])
  })

  it('loads the pay screen as a page of its own, the only kind Razorpay’s form is allowed on', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    dom.replies.push({ status: 200, body: shopReply() })
    await dom.mount(<Shop brandId={brandId} />, sessionAs('brand_admin'))
    await tick(box(/SEO: show up/))
    await dom.click('Continue to payment')
    // a move inside the app would keep this page's security policy, which blocks the payment form
    expect(assign).toHaveBeenCalledWith(`/b/${brandId}/order/pay`)
    expect(pushed).toEqual([])
    assign.mockRestore()
  })

  it('opens campaigns with Meta, shows the platforms chosen, and adds the AI credit when AI makes content', async () => {
    dom.replies.push({ status: 200, body: shopReply() })
    await dom.mount(<Shop brandId={brandId} />, sessionAs('brand_admin'))
    await tick(box(/Run campaigns/))
    expect(dom.text()).toContain('Selected: Meta.')
    expect(dom.text()).toContain('₹3,500')
    await tick(box(/Content for your posts and ads/))
    expect(saved().content).toBe('both')
    expect(dom.text()).toContain('AI content credit')
    expect(dom.text()).toContain('₹11,210')
  })

  it('never adds a platform that is already running, so another one can still be bought', async () => {
    const running = metaRunning()
    dom.replies.push({ status: 200, body: running })
    await dom.mount(<Shop brandId={brandId} />, sessionAs('brand_admin'))
    await tick(box(/Run campaigns/))
    expect(saved().platforms).toEqual([])
    expect(dom.text()).toContain('Choose at least one platform.')
    expect(dom.text()).not.toContain('Selected: Meta.')
    expect(dom.text()).toContain('Nothing chosen yet.')
  })

  it('says payments are not set up when they are off, and still shows prices', async () => {
    dom.replies.push({ status: 200, body: shopReply({ payments: 'off' }) })
    await dom.mount(<Shop brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Payments are not set up yet.')
    expect(dom.text()).toContain('₹6,000')
  })
})

describe('platforms and content', () => {
  it('saves each platform with posts, ads or both, and the monthly ad budget', async () => {
    window.sessionStorage.setItem(
      `order-draft:${brandId}`,
      JSON.stringify({
        ...emptyDraft(),
        campaigns: true,
        platforms: [{ key: 'meta', organic: true, paid: false, adCapInr: 0 }],
      }),
    )
    dom.replies.push({ status: 200, body: shopReply() })
    await dom.mount(<Platforms brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('You chose posts only')
    await tick(box(/Paid ads/))
    dom.type('cap-meta', '20,000')
    await dom.settle()
    expect(saved().platforms).toEqual([{ key: 'meta', organic: true, paid: true, adCapInr: 20000 }])
    expect(dom.text()).toContain('Campaign fee')
    await tick(box(/LinkedIn/))
    expect(
      saved()
        .platforms.map((p: { key: string }) => p.key)
        .sort(),
    ).toEqual(['linkedin', 'meta'])
    expect(dom.text()).toContain('₹7,000')
    // TikTok and Pinterest cannot be chosen yet
    expect(dom.text()).toContain('Coming later')
    await dom.click('Save and back to your order')
    expect(pushed).toEqual([`/b/${brandId}/order`])
  })

  it('says what was already bought on a platform, and never says posts only for a customer who bought ads', async () => {
    dom.replies.push({
      status: 200,
      body: shopReply({
        running: [{ key: 'meta', organic: true, paid: true, adCapInr: 20000 }],
        services: shopReply().services.map((s) => (s.key === 'meta' ? { ...s, bought: true } : s)),
      }),
    })
    await dom.mount(<Platforms brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('You chose: posts and paid ads, up to ₹20,000 a month')
    expect(dom.text()).toContain('is already running with paid ads, up to ₹20,000 a month')
    expect(dom.text()).not.toContain('You chose posts only')
    expect(dom.text()).toContain('Already running')
  })

  it('adds a second platform without charging again for the one already running', async () => {
    window.sessionStorage.setItem(
      `order-draft:${brandId}`,
      JSON.stringify({
        ...emptyDraft(),
        campaigns: true,
        platforms: [{ key: 'meta', organic: true, paid: false, adCapInr: 0 }],
      }),
    )
    dom.replies.push({ status: 200, body: metaRunning() })
    await dom.mount(<Platforms brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('Meta campaigns₹3,500')
    await tick(box(/LinkedIn/))
    expect(saved().platforms.map((p: { key: string }) => p.key)).toEqual(['linkedin'])
    expect(dom.text()).not.toContain('₹7,000')
    expect(box(/Meta:/).checked).toBe(true)
    expect(box(/Meta:/).disabled).toBe(true)
  })

  it('points to Photos for the customer’s own files and says they must have the right to use them', async () => {
    await dom.mount(<ContentSource brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('you confirm it is yours, or you have the right to')
    expect(dom.host.querySelector(`a[href="/b/${brandId}/photos"]`)).not.toBeNull()
  })

  it('keeps the AI limits and tools, and hides them when the customer uploads everything', async () => {
    await dom.mount(<ContentSource brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('Make it with AI tools')
    await tick(box(/Both/))
    expect(dom.text()).toContain('Make it with AI tools')
    dom.type('cap', '8000')
    dom.type('batch', '300')
    await dom.settle()
    expect(saved()).toMatchObject({ content: 'both', aiCapInr: 8000, askAboveInr: 300 })
    await tick(
      box(/Use Runway/) ?? (dom.host.querySelector('input[aria-label="Use Runway"]') as HTMLInputElement),
    )
  })
})

describe('checkout', () => {
  const chosen = () =>
    window.sessionStorage.setItem(
      `order-draft:${brandId}`,
      JSON.stringify({ ...emptyDraft(), services: ['seo', 'geo'] }),
    )
  const created = (over: Record<string, unknown> = {}) => ({
    status: 201,
    body: {
      orderId: 'o1',
      provider: 'stand_in',
      providerOrderId: 'order_standin_1',
      keyId: null,
      amountPaise: 1_298_000,
      lines: [],
      subtotalInrMicros: inr(11000),
      gstPercent: 18,
      gstInrMicros: inr(1980),
      totalInrMicros: inr(12980),
      ...over,
    },
  })

  // The pay screen with a state chosen: Maharashtra, another state than the seller's.
  const mountCheckout = async (state = '27') => {
    await dom.mount(<Checkout brandId={brandId} />, sessionAs('brand_admin'))
    dom.type('bill-state', state)
    await dom.settle()
  }

  it('needs the terms ticked before it will pay, and starts unticked', async () => {
    chosen()
    dom.replies.push({ status: 200, body: shopReply() })
    await mountCheckout()
    expect(dom.text()).toContain('Test payment.')
    expect(dom.button('Pay ₹12,980 (test payment)').disabled).toBe(true)
    expect(box(/I accept/).checked).toBe(false)
    await tick(box(/I accept/))
    expect(dom.button('Pay ₹12,980 (test payment)').disabled).toBe(false)
    expect(dom.text()).toContain('Next payment due on')
    expect(dom.text()).toContain('₹12,980 including GST, if you want another month')
    expect(dom.text()).toContain('Nothing is charged automatically')
    expect(dom.text()).not.toMatch(/renew/i)
  })

  it('pays with the test button: sends the choices, never an amount, then goes to the receipt and forgets the draft', async () => {
    chosen()
    dom.replies.push({ status: 200, body: shopReply() }, created(), { status: 200, body: { status: 'paid' } })
    await mountCheckout()
    await tick(box(/I accept/))
    await dom.click('Pay ₹12,980 (test payment)')
    const writes = dom.writes()
    expect(writes[0]?.url).toBe(`/api/v1/brands/${brandId}/orders`)
    expect(writes[0]?.body).toEqual({
      selection: { services: ['seo', 'geo'], platforms: [], content: 'own', aiTools: [] },
      acceptedTerms: true,
      billing: { stateCode: '27' },
    })
    expect(writes[1]?.url).toBe(`/api/v1/brands/${brandId}/orders/o1/stand-in-pay`)
    expect(pushed).toEqual([`/b/${brandId}/order/welcome?order=o1`])
    expect(window.sessionStorage.getItem(`order-draft:${brandId}`)).toBeNull()
  })

  it('leaves out of the order what is already running, whatever an older choice in this tab says', async () => {
    window.sessionStorage.setItem(
      `order-draft:${brandId}`,
      JSON.stringify({
        ...emptyDraft(),
        services: ['seo', 'aeo'],
        campaigns: true,
        platforms: [{ key: 'meta', organic: true, paid: false, adCapInr: 0 }],
      }),
    )
    dom.replies.push({ status: 200, body: metaRunning() }, created({ totalInrMicros: inr(7080) }), {
      status: 200,
      body: { status: 'paid' },
    })
    await mountCheckout()
    await tick(box(/I accept/))
    await dom.click('Pay ₹7,080 (test payment)')
    expect(dom.writes()[0]?.body).toMatchObject({ selection: { services: ['seo'], platforms: [] } })
  })

  it('stops before any payment when the server’s price is not the one on the screen', async () => {
    chosen()
    dom.replies.push({ status: 200, body: shopReply() }, created({ totalInrMicros: inr(13000) }))
    await mountCheckout()
    await tick(box(/I accept/))
    await dom.click('Pay ₹12,980 (test payment)')
    expect(dom.text()).toContain('The price changed to ₹13,000')
    expect(dom.writes()).toHaveLength(1)
    expect(pushed).toEqual([])
  })

  it('opens Razorpay’s form for the real provider and confirms with its signature', async () => {
    chosen()
    dom.replies.push(
      { status: 200, body: shopReply({ payments: 'razorpay' }) },
      created({ provider: 'razorpay', keyId: 'rzp_test_abcdefgh12', providerOrderId: 'order_R1' }),
      { status: 200, body: { status: 'paid' } },
    )
    razorpay.mockResolvedValue({
      razorpay_payment_id: 'pay_1',
      razorpay_order_id: 'order_R1',
      razorpay_signature: 'sig',
    })
    await mountCheckout()
    await tick(box(/I accept/))
    await dom.click('Pay ₹12,980')
    expect(razorpay).toHaveBeenCalledWith(
      expect.objectContaining({
        keyId: 'rzp_test_abcdefgh12',
        amountPaise: 1_298_000,
        providerOrderId: 'order_R1',
      }),
    )
    expect(dom.writes()[1]).toMatchObject({
      url: `/api/v1/brands/${brandId}/orders/o1/confirm`,
      body: { paymentId: 'pay_1', signature: 'sig' },
    })
    expect(pushed).toEqual([`/b/${brandId}/order/welcome?order=o1`])
  })

  it('does not say nothing was charged when the money was taken and only the confirming failed', async () => {
    chosen()
    dom.replies.push(
      { status: 200, body: shopReply({ payments: 'razorpay' }) },
      created({ provider: 'razorpay', keyId: 'rzp_test_abcdefgh12', providerOrderId: 'order_R1' }),
      { status: 503, body: { error: { code: 'unavailable', message: 'Try again.' } } },
    )
    razorpay.mockResolvedValue({
      razorpay_payment_id: 'pay_1',
      razorpay_order_id: 'order_R1',
      razorpay_signature: 'sig',
    })
    await mountCheckout()
    await tick(box(/I accept/))
    await dom.click('Pay ₹12,980')
    expect(dom.text()).toContain('Do not pay again')
    expect(dom.text()).not.toContain('Nothing was charged')
    expect(dom.button('Pay ₹12,980').disabled).toBe(true)
  })

  it('says nothing was charged when the person closes the form', async () => {
    chosen()
    dom.replies.push(
      { status: 200, body: shopReply({ payments: 'razorpay' }) },
      created({ provider: 'razorpay', keyId: 'rzp_test_abcdefgh12' }),
    )
    razorpay.mockResolvedValue(null)
    await mountCheckout()
    await tick(box(/I accept/))
    await dom.click('Pay ₹12,980')
    expect(dom.text()).toContain('The payment was not completed. Nothing was charged.')
    expect(dom.writes()).toHaveLength(1)
    expect(pushed).toEqual([])
  })

  it('needs the state before it will pay, and shows CGST and SGST in the seller’s state, IGST in another', async () => {
    chosen()
    dom.replies.push({ status: 200, body: shopReply() })
    await dom.mount(<Checkout brandId={brandId} />, sessionAs('brand_admin'))
    await tick(box(/I accept/))
    expect(dom.button('Pay ₹12,980 (test payment)').disabled).toBe(true)
    expect(dom.text()).toContain('Choose your state first.')
    expect(dom.text()).toContain('GST 18%')
    const options = [...dom.host.querySelectorAll('#bill-state option')].map((o) => o.textContent)
    expect(options).toEqual(['Choose your state', 'Maharashtra', 'Karnataka'])
    dom.type('bill-state', '29')
    await dom.settle()
    expect(dom.text()).toContain('CGST 9%₹990')
    expect(dom.text()).toContain('SGST 9%₹990')
    expect(dom.text()).not.toContain('IGST')
    expect(dom.button('Pay ₹12,980 (test payment)').disabled).toBe(false)
    dom.type('bill-state', '27')
    await dom.settle()
    expect(dom.text()).toContain('IGST 18%₹1,980')
    expect(dom.text()).not.toContain('CGST')
  })

  it('checks the GSTIN in plain words and sends it, the legal name and the address with the order', async () => {
    chosen()
    dom.replies.push({ status: 200, body: shopReply() }, created(), { status: 200, body: { status: 'paid' } })
    await mountCheckout('27')
    await tick(box(/I accept/))
    dom.type('bill-gstin', '27ABCDE1234')
    await dom.settle()
    expect(dom.text()).toContain('This GSTIN does not look right. It has 15 letters and digits')
    expect(dom.button('Pay ₹12,980 (test payment)').disabled).toBe(true)
    dom.type('bill-gstin', '29abcde1234f1zw')
    await dom.settle()
    expect(dom.text()).toContain(
      'This GSTIN is registered in another state. Choose Karnataka, or check the GSTIN.',
    )
    dom.type('bill-gstin', '27abcde1234f1z0')
    dom.type('bill-name', ' Example Buyer LLP ')
    dom.type('bill-address', '9 Sample Street')
    await dom.settle()
    await dom.click('Pay ₹12,980 (test payment)')
    expect(dom.writes()[0]?.body).toMatchObject({
      billing: {
        stateCode: '27',
        gstin: '27ABCDE1234F1Z0',
        legalName: 'Example Buyer LLP',
        address: '9 Sample Street',
      },
    })
  })
})

describe('the receipt and what comes after', () => {
  const order = (state: 'paid' | 'created') => ({
    id: 'o1',
    state,
    lines: [
      { serviceKey: 'seo', label: 'SEO', amountInrMicros: inr(6000) },
      { serviceKey: 'geo', label: 'GEO', amountInrMicros: inr(5000) },
    ],
    subtotalInrMicros: inr(11000),
    gstPercent: 18,
    gstInrMicros: inr(1980),
    totalInrMicros: inr(12980),
    selection: { services: ['seo', 'geo'], platforms: [], content: 'own', aiTools: [] },
    provider: 'stand_in',
    providerOrderId: 'order_standin_1',
    invoiceNo: state === 'paid' ? 'INV/2627/000001' : null,
    paidAt: state === 'paid' ? '2026-12-16T14:31:00.000Z' : null,
    periodStart: state === 'paid' ? '2026-12-16' : null,
    periodEnd: state === 'paid' ? '2027-01-15' : null,
    method: state === 'paid' ? 'test payment' : null,
    billing: {
      state: { code: '27', name: 'Maharashtra' },
      gstin: null,
      legalName: null,
      address: null,
      sez: false,
    },
    tax:
      state === 'paid'
        ? { kind: 'igst', cgstInrMicros: '0', sgstInrMicros: '0', igstInrMicros: inr(1980) }
        : null,
    invoiceStatus: state === 'paid' ? 'ready' : null,
  })

  it('thanks the customer and shows the invoice, the period and the lines', async () => {
    window.history.pushState({}, '', '/b/x/order/welcome?order=o1')
    dom.replies.push({ status: 200, body: order('paid') })
    await dom.mount(<Welcome brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Payment received. Thank you, Me.')
    expect(text).toContain('we are emailing a confirmation to')
    expect(text).toContain('INV/2627/000001')
    expect(text).toContain('IGST 18%')
    const link = dom.host.querySelector<HTMLAnchorElement>('a[download]')
    expect(link?.textContent).toBe('Download invoice')
    expect(link?.getAttribute('href')).toBe(`/api/v1/brands/${brandId}/orders/o1/invoice`)
    expect(text).toContain('16 Dec 2026 to 15 Jan 2027')
    expect(text).toContain('₹12,980')
    expect(text).toContain('Nothing to connect for the services you chose.')
  })

  it('shows CGST and SGST on the receipt, and says when the invoice is not ready yet instead of a link', async () => {
    window.history.pushState({}, '', '/b/x/order/welcome?order=o1')
    dom.replies.push({
      status: 200,
      body: {
        ...order('paid'),
        tax: { kind: 'cgst_sgst', cgstInrMicros: inr(990), sgstInrMicros: inr(990), igstInrMicros: '0' },
        invoiceStatus: 'being_set_up',
      },
    })
    await dom.mount(<Welcome brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('CGST 9%₹990')
    expect(dom.text()).toContain('SGST 9%₹990')
    expect(dom.text()).toContain('Invoice details are being set up.')
    expect(dom.host.querySelector('a[download]')).toBeNull()
  })

  it('waits when the order is not yet confirmed, and does not claim it was paid', async () => {
    window.history.pushState({}, '', '/b/x/order/welcome?order=o1')
    dom.replies.push({ status: 200, body: order('created') })
    await dom.mount(<Welcome brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Waiting for your bank to confirm')
    expect(dom.text()).not.toContain('Payment received')
  })

  it('lists each service with where it really stands, Setting up until its questionnaire is done', async () => {
    dom.replies.push({
      status: 200,
      body: {
        items: [
          {
            key: 'seo',
            name: 'SEO',
            plain: 'p',
            state: 'setting_up',
            paused: false,
            periodStart: null,
            periodEnd: null,
            monthlyFeeInrMicros: null,
          },
          {
            key: 'geo',
            name: 'GEO',
            plain: 'p',
            state: 'working',
            paused: false,
            periodStart: null,
            periodEnd: null,
            monthlyFeeInrMicros: null,
          },
        ],
      },
    })
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Your services are being set up')
    expect(dom.text()).toContain('Waiting for your questionnaire before its agents start.')
    expect(dom.text()).toContain('Its agents are working now.')
  })

  it('says honestly that a finished questionnaire is no longer being waited for, and offers ideas', async () => {
    dom.replies.push({
      status: 200,
      body: {
        questionnaireFinished: true,
        items: [
          {
            key: 'seo',
            name: 'SEO',
            plain: 'p',
            state: 'setting_up',
            paused: false,
            periodStart: null,
            periodEnd: null,
            monthlyFeeInrMicros: null,
          },
        ],
      },
    })
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).not.toContain('Waiting for your questionnaire')
    expect(dom.text()).toContain('Set up by our team.')
    expect(dom.text()).toContain(
      'Your questionnaire is done. Your answers are saved as your confirmed facts. Ask for ideas and pictures any time on Ideas and scripts.',
    )
    const ask = dom.host.querySelector(`a[href="/b/${brandId}/ideas"]`)
    expect(ask?.textContent).toBe('Ask for ideas or a picture post')
  })

  it('names the platforms bought on the connect step, and says nothing is lost on leaving', async () => {
    window.history.pushState({}, '', '/b/x/order/welcome?order=o1')
    dom.replies.push({
      status: 200,
      body: {
        ...order('paid'),
        selection: {
          services: ['seo'],
          platforms: [
            { key: 'meta', organic: true, paid: true, adCapInr: 20000 },
            { key: 'linkedin', organic: true, paid: false },
          ],
          content: 'own',
          aiTools: [],
        },
      },
    })
    await dom.mount(<Welcome brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Instagram, Facebook and LinkedIn, so the right posts are prepared.')
    expect(dom.text()).toContain('You can leave and come back. Nothing is lost.')
  })

  it('puts the time of payment (India time) beside the date, and prints the receipt on request', async () => {
    window.history.pushState({}, '', '/b/x/order/welcome?order=o1')
    dom.replies.push({ status: 200, body: order('paid') })
    const print = vi.fn()
    window.print = print
    await dom.mount(<Welcome brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('16 Dec 2026, 20:01')
    await dom.click('Print receipt')
    expect(print).toHaveBeenCalledTimes(1)
  })

  it('names the limits already set, once they can be read', async () => {
    dom.replies.push(
      { status: 200, body: { items: [] } },
      {
        status: 200,
        body: {
          month: '2026-12',
          from: '2026-12-01T00:00:00.000Z',
          to: '2027-01-01T00:00:00.000Z',
          agentWork: { total: { usdMicros: '0', inrMicros: '0' }, byAgent: [] },
          fee: { monthlyInrMicros: null, periodStart: null, periodEnd: null },
          spent: [],
          alerts: [],
          limits: {
            ai: { limitInr: 6000, usedInrMicros: '0', expectedInrMicros: '0' },
            ads: [{ platform: 'meta', limitInr: 20000, usedInrMicros: '0', expectedInrMicros: '0' }],
            overall: { limitInr: 30000, usedInrMicros: '0', expectedInrMicros: '0', chosen: true },
          },
          settings: {
            alertAt50: false,
            alertAt80: true,
            alertAt100: true,
            alertEarly: true,
            alertLowCredit: true,
            alertWaiting: true,
            onLimit: 'pause_and_ask',
          },
          resetsOn: '2027-01-01',
        },
      },
    )
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain(
      'Your spending limits are already set: ₹6,000 for AI content, ₹20,000 for Meta ads, and ₹30,000 for both together. Agent work is in your fee and never counts against them.',
    )
  })

  it('says the general thing about limits when they cannot be read', async () => {
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Your spending limits cover AI content and ads only.')
  })

  it('lets the customer sign out for the day from the starting screen', async () => {
    dom.replies.push({ status: 200, body: { items: [] } })
    await dom.mount(<Starting brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Done for today: sign out and come back later')
    expect(signedOut).toHaveBeenCalledTimes(1)
    expect(pushed).toEqual(['/sign-in'])
  })
})

describe('while paid ads are not on sale', () => {
  const off = () => shopReply({ paidAds: false })
  // The page may say once that ads are not sold yet; nothing else about them.
  const words = () => dom.text().replaceAll('Paid ads are not on sale yet.', '')
  const keep = (platforms: unknown[]) =>
    window.sessionStorage.setItem(
      `order-draft:${brandId}`,
      JSON.stringify({ ...emptyDraft(), campaigns: true, platforms }),
    )

  it('offers posts only on each platform: no ads box and no ad budget', async () => {
    keep([])
    dom.replies.push({ status: 200, body: off() })
    await dom.mount(<Platforms brandId={brandId} />, sessionAs('brand_admin'))
    await tick(box(/Meta/))
    expect(saved().platforms).toEqual([{ key: 'meta', organic: true, paid: false, adCapInr: 0 }])
    expect(dom.text()).toContain('Google: YouTube')
    expect(words()).not.toMatch(/paid ads|ad budget|ad spend|Meta ads|LinkedIn ads/i)
  })

  it('says nothing of ads in the shop', async () => {
    keep([{ key: 'meta', organic: true, paid: false, adCapInr: 0 }])
    dom.replies.push({ status: 200, body: off() })
    await dom.mount(<Shop brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Social media posts')
    expect(dom.text()).toContain('Selected: Meta.')
    expect(words()).not.toMatch(/paid campaigns|ads\b|ad spend/i)
  })

  it('pays for posts only, even when ads were chosen in this tab before they came off sale', async () => {
    keep([{ key: 'meta', organic: false, paid: true, adCapInr: 20000 }])
    dom.replies.push({ status: 200, body: off() })
    await dom.mount(<Checkout brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Posts on Instagram and Facebook')
    expect(dom.text()).not.toMatch(/ad budget|ads\b/i)
  })
})
