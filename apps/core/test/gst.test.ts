import { describe, expect, it } from 'vitest'
import {
  checkBilling,
  GST_STATES,
  halfRate,
  sellerStateOf,
  splitTax,
  stateName,
} from '../src/payments/gst.ts'
import { gstOf, PricingError } from '../src/payments/pricing.ts'

const inr = (n: number) => BigInt(n) * 1_000_000n
const paise = (n: number) => BigInt(n) * 10_000n

describe('the GST states', () => {
  it('has all 28 states and 8 union territories, each code once, and names a code', () => {
    expect(GST_STATES).toHaveLength(36)
    expect(new Set(GST_STATES.map((s) => s.code)).size).toBe(36)
    for (const s of GST_STATES) expect(s.code).toMatch(/^[0-9]{2}$/)
    expect(stateName('29')).toBe('Karnataka')
    expect(stateName('27')).toBe('Maharashtra')
    expect(stateName('38')).toBe('Ladakh')
    expect(stateName('25')).toBeNull()
    expect(stateName('99')).toBeNull()
    expect(stateName(null)).toBeNull()
  })

  it('reads the seller state from the first two digits of a well-formed GSTIN only', () => {
    expect(sellerStateOf('29ABCDE1234F1Z5')).toBe('29')
    expect(sellerStateOf('99ABCDE1234F1Z5')).toBeNull()
    expect(sellerStateOf('29ABCDE1234F1X5')).toBeNull()
    expect(sellerStateOf('')).toBeNull()
    expect(sellerStateOf(null)).toBeNull()
  })
})

describe("the customer's invoice details", () => {
  const refusal = (input: Parameters<typeof checkBilling>[0]): string => {
    try {
      checkBilling(input)
    } catch (error) {
      expect(error).toBeInstanceOf(PricingError)
      return (error as PricingError).code
    }
    throw new Error('not refused')
  }

  it('needs a known state; the GSTIN, legal name and address are optional and blank is none', () => {
    expect(checkBilling({ stateCode: '27' })).toEqual({
      stateCode: '27',
      gstin: null,
      legalName: null,
      address: null,
      sez: false,
    })
    expect(checkBilling({ stateCode: '27', gstin: ' ', legalName: '', address: '  ' })).toMatchObject({
      gstin: null,
      legalName: null,
      address: null,
    })
    expect(refusal({ stateCode: '25' })).toBe('unknown_state')
    expect(refusal({ stateCode: '' })).toBe('unknown_state')
  })

  it('takes a GSTIN in capitals or small letters and with spaces, and refuses a wrong form', () => {
    const named = { stateCode: '27', legalName: 'Example Traders', address: '1 Test Road' }
    expect(checkBilling({ ...named, gstin: '27abcde1234f1z5' }).gstin).toBe('27ABCDE1234F1Z5')
    expect(checkBilling({ ...named, gstin: '27ABCDE 1234F1Z5' }).gstin).toBe('27ABCDE1234F1Z5')
    expect(refusal({ stateCode: '27', gstin: '27ABCDE1234F1Z' })).toBe('bad_gstin')
    expect(refusal({ stateCode: '27', gstin: '27ABCDE1234F1Y5' })).toBe('bad_gstin')
    expect(refusal({ stateCode: '27', gstin: 'X7ABCDE1234F1Z5' })).toBe('bad_gstin')
  })

  it('refuses a GSTIN of another state than the one chosen, and says which state it is', () => {
    expect(refusal({ stateCode: '27', gstin: '29ABCDE1234F1Z5' })).toBe('gstin_other_state')
    expect(() => checkBilling({ stateCode: '27', gstin: '29ABCDE1234F1Z5' })).toThrow(/Choose Karnataka/)
  })

  it('asks for the registered name and address with a GSTIN, as a tax invoice to a registered buyer must show them', () => {
    const gstin = '27ABCDE1234F1Z5'
    expect(refusal({ stateCode: '27', gstin })).toBe('gstin_needs_details')
    expect(refusal({ stateCode: '27', gstin, legalName: 'Example Traders' })).toBe('gstin_needs_details')
    expect(refusal({ stateCode: '27', gstin, address: '1 Test Road' })).toBe('gstin_needs_details')
  })

  it('refuses a name or address the invoice cannot print, and keeps accented and typographic letters', () => {
    expect(refusal({ stateCode: '29', legalName: 'शर्मा ट्रेडर्स' })).toBe('bad_characters')
    expect(refusal({ stateCode: '29', address: 'ಬೆಂಗಳೂರು' })).toBe('bad_characters')
    expect(
      checkBilling({ stateCode: '29', legalName: 'Café “Sai” – Traders', address: 'Who? Road' }),
    ).toMatchObject({
      legalName: 'Café “Sai” – Traders',
      address: 'Who? Road',
    })
  })

  it('keeps the address short enough to stay on the page', () => {
    expect(refusal({ stateCode: '29', address: 'a\nb\nc\nd\ne\nf\ng' })).toBe('address_too_long')
    expect(checkBilling({ stateCode: '29', address: 'a\nb\nc\nd\ne\nf' }).address).toBe('a\nb\nc\nd\ne\nf')
  })

  it('trims the legal name and the address', () => {
    expect(
      checkBilling({ stateCode: '29', legalName: '  Example Traders Pvt Ltd ', address: ' 1 Test Road ' }),
    ).toMatchObject({ legalName: 'Example Traders Pvt Ltd', address: '1 Test Road' })
  })
})

describe('the tax split', () => {
  it('is CGST and SGST, half each, in the seller’s state, and IGST in any other', () => {
    const gst = gstOf(inr(11000), 18)
    expect(gst).toBe(inr(1980))
    expect(splitTax(gst, '29', '29')).toEqual({
      kind: 'cgst_sgst',
      cgstInrMicros: inr(990),
      sgstInrMicros: inr(990),
      igstInrMicros: 0n,
    })
    expect(splitTax(gst, '29', '27')).toEqual({
      kind: 'igst',
      cgstInrMicros: 0n,
      sgstInrMicros: 0n,
      igstInrMicros: inr(1980),
    })
  })

  it('adds up to the tax charged to the paisa for odd amounts', () => {
    // ₹1,234.57 at 18% is ₹222.2226, charged as ₹222.22 (22,222 paise): CGST 11,111 paise, SGST 11,111.
    const even = gstOf(paise(123_457), 18)
    expect(even).toBe(paise(22_222))
    // ₹0.07 at 18% is 1.26 paise, charged as 1 paisa: CGST takes it, SGST is 0.
    const one = gstOf(paise(7), 18)
    expect(one).toBe(paise(1))
    expect(splitTax(one, '29', '29')).toMatchObject({ cgstInrMicros: paise(1), sgstInrMicros: 0n })
    // ₹1,000.03 at 18% is ₹180.0054, charged as ₹180.01: an odd number of paise.
    const odd = gstOf(paise(100_003), 18)
    expect(odd).toBe(paise(18_001))
    const split = splitTax(odd, '29', '29')
    expect(split.cgstInrMicros).toBe(paise(9_001))
    expect(split.sgstInrMicros).toBe(paise(9_000))
    for (let p = 1; p < 2_000; p += 37) {
      const tax = gstOf(paise(p * 101), 18)
      const s = splitTax(tax, '07', '07')
      expect(s.cgstInrMicros + s.sgstInrMicros, String(p)).toBe(tax)
      expect(s.cgstInrMicros % 10_000n).toBe(0n)
      expect(s.cgstInrMicros - s.sgstInrMicros <= paise(1)).toBe(true)
    }
  })

  it('writes the half rate plainly', () => {
    expect(halfRate(18)).toBe('9')
    expect(halfRate(5)).toBe('2.5')
  })
})

// A supply to a Special Economic Zone is between states for GST, wherever the zone is (IGST Act section 7(5)(b)).
describe('a customer in a Special Economic Zone', () => {
  const sez = {
    stateCode: '29',
    gstin: '29ABCDE1234F1Z5',
    legalName: 'Example Zone Unit',
    address: '1 Zone Road',
    sez: true,
  }

  it('is kept as such, and as not SEZ when not said', () => {
    expect(checkBilling(sez).sez).toBe(true)
    expect(checkBilling({ stateCode: '29' }).sez).toBe(false)
  })

  it('must give its GSTIN', () => {
    expect(() => checkBilling({ stateCode: '29', sez: true })).toThrow(
      expect.objectContaining({ code: 'sez_needs_gstin' }),
    )
  })

  it('is charged IGST even in the seller’s own state', () => {
    expect(splitTax(inr(1800), '29', '29', true)).toEqual({
      kind: 'igst',
      cgstInrMicros: 0n,
      sgstInrMicros: 0n,
      igstInrMicros: inr(1800),
    })
    expect(splitTax(inr(1800), '29', '29').kind).toBe('cgst_sgst')
  })
})
