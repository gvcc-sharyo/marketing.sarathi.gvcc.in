// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountInvoices } from '../src/screens/AccountInvoices'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/account',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const states = [
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
]
const item = (orderId: string, status: string, invoiceNo: string, paidAt = '2026-12-27T20:00:00.000Z') => ({
  orderId,
  invoiceNo,
  paidAt,
  totalInrMicros: '7080000000',
  status,
})

describe('the invoices on Account', () => {
  it('lists each payment with its date in India, number, amount and a Download link when ready', async () => {
    dom.replies.push({
      status: 200,
      body: {
        items: [
          item('o2', 'ready', 'INV/2627/000002'),
          item('o1', 'being_set_up', 'INV/2627/000001', '2026-12-01T10:00:00.000Z'),
        ],
        states,
      },
    })
    await dom.mount(<AccountInvoices brandId={brandId} />, sessionAs('brand_admin'))
    const text = dom.text()
    expect(text).toContain('Invoices')
    // 20:00 UTC on 27 December is 28 December in India
    expect(text).toContain('28 Dec 2026')
    expect(text).toContain('INV/2627/000002')
    expect(text).toContain('₹7,080')
    expect(text).toContain('Invoice details are being set up.')
    const links = [...dom.host.querySelectorAll('a[download]')].map((a) => a.getAttribute('href'))
    expect(links).toEqual([`/api/v1/brands/${brandId}/orders/o2/invoice`])
    expect(dom.calls[0]?.url).toBe(`/api/v1/brands/${brandId}/invoices`)
  })

  it('says there are no invoices yet instead of an empty table', async () => {
    dom.replies.push({ status: 200, body: { items: [], states } })
    await dom.mount(<AccountInvoices brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('No invoices yet.')
    expect(dom.host.querySelector('table')).toBeNull()
  })

  it('asks for the state on an older order, sends it, and then offers the download', async () => {
    dom.replies.push(
      { status: 200, body: { items: [item('o1', 'needs_state', 'INV/2026-27/0001')], states } },
      { status: 200, body: { status: 'added' } },
      { status: 200, body: { items: [item('o1', 'ready', 'INV/2026-27/0001')], states } },
    )
    await dom.mount(<AccountInvoices brandId={brandId} />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Add your state to get this invoice.')
    expect(dom.host.querySelector('a[download]')).toBeNull()
    await dom.click('Add your state')
    expect(dom.button('Save and get the invoice').disabled).toBe(true)
    // The form is a body of the invoices box, so its text does not sit against the box's edge.
    expect(dom.host.querySelector('form[aria-label="Add your state"]')?.matches('.panel > .pb')).toBe(true)
    dom.type('old-bill-state', '29')
    dom.type('old-bill-gstin', '27ABCDE1234F1Z0')
    await dom.settle()
    expect(dom.text()).toContain('Choose Maharashtra, or check the GSTIN.')
    expect(dom.button('Save and get the invoice').disabled).toBe(true)
    dom.type('old-bill-gstin', '')
    await dom.settle()
    await dom.submit('Save and get the invoice')
    expect(dom.writes()).toEqual([
      {
        url: `/api/v1/brands/${brandId}/orders/o1/billing`,
        method: 'POST',
        body: { stateCode: '29' },
      },
    ])
    expect(dom.host.querySelector('a[download]')?.getAttribute('href')).toBe(
      `/api/v1/brands/${brandId}/orders/o1/invoice`,
    )
    expect(dom.text()).not.toContain('Add your state to get this invoice.')
  })

  it('shows the core’s refusal in its own words', async () => {
    dom.replies.push(
      { status: 200, body: { items: [item('o1', 'needs_state', 'INV/2026-27/0001')], states } },
      {
        status: 409,
        body: { error: { code: 'billing_set', message: 'This invoice already has its details.' } },
      },
    )
    await dom.mount(<AccountInvoices brandId={brandId} />, sessionAs('brand_admin'))
    await dom.click('Add your state')
    dom.type('old-bill-state', '27')
    await dom.settle()
    await dom.submit('Save and get the invoice')
    expect(dom.text()).toContain('This invoice already has its details.')
  })
})

describe('the SEZ tick box', () => {
  it('is off to begin with, and ticking it makes the GSTIN, name and address required', async () => {
    dom.replies.push({
      status: 200,
      body: { items: [item('o3', 'needs_state', 'INV/2026-27/0001')], states },
    })
    await dom.mount(<AccountInvoices brandId={brandId} />, sessionAs('brand_admin'))
    const open = [...dom.host.querySelectorAll('button')].find((b) => b.textContent === 'Add your state')!
    await act(async () => open.click())
    const box = dom.host.querySelector<HTMLInputElement>('#old-bill-sez')!
    expect(box.checked).toBe(false)
    expect(dom.host.querySelector<HTMLInputElement>('#old-bill-gstin')!.required).toBe(false)
    await act(async () => box.click())
    expect(box.checked).toBe(true)
    for (const id of ['gstin', 'name', 'address']) {
      expect(dom.host.querySelector<HTMLInputElement>(`#old-bill-${id}`)!.required, id).toBe(true)
    }
  })
})
