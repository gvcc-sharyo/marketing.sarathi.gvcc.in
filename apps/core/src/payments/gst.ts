import { winAnsiSafe } from '../reports/pdf.ts'
import { PricingError } from './pricing.ts'

// What a GST tax invoice needs beyond the price (CGST Rule 46; owner ruling R243): the service's SAC, the states by
// their GST code, the customer's GSTIN checked, and the tax split into CGST and SGST (same state) or IGST.

// Advertising services (owner, R243). The ad budget is paid by the customer to the platform and is not invoiced.
export const SAC = '998361'

// Every state and union territory by its GST state code. 25 (Daman and Diu) was merged into 26 in 2020 and 28 is
// the undivided Andhra Pradesh: neither is given to a new registration.
export const GST_STATES: ReadonlyArray<{ code: string; name: string }> = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
]

export function stateName(code: string | null | undefined): string | null {
  return GST_STATES.find((s) => s.code === code)?.name ?? null
}

// Two digits of state, the ten-character PAN, the entity number, Z, and a check character.
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

// The seller's state is the first two digits of its GSTIN; null when the GSTIN is unset, malformed or names no state.
export function sellerStateOf(gstin: string | null | undefined): string | null {
  if (!gstin || !GSTIN_PATTERN.test(gstin)) return null
  const code = gstin.slice(0, 2)
  return stateName(code) ? code : null
}

export interface Billing {
  stateCode: string
  gstin: string | null
  legalName: string | null
  address: string | null
  sez: boolean
}

const blankToNull = (s: string | null | undefined): string | null => {
  const t = (s ?? '').trim()
  return t === '' ? null : t
}

// The invoice's font has Latin letters only: anything else would print as question marks, for good.
export const printable = (text: string): boolean =>
  [...text].every((ch) => ch === '?' || winAnsiSafe(ch) !== '?')

// More lines than this would push the invoice's figures off its one page.
const ADDRESS_LINES = 6

// The customer's invoice details as typed, checked: a known state; a GSTIN (when given) in the right form and of that
// state, with the registered name and address a tax invoice must then show (Rule 46); and text the invoice can print.
// The 15th character of a GSTIN is a check digit over the other fourteen (mod 36, weights 1 and 2 in turn), so a
// mistyped number is caught before it reaches an invoice.
const GSTIN_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
export function gstinCheckDigit(gstin: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_DIGITS.indexOf(gstin[i] ?? '0') * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return GSTIN_DIGITS[(36 - (sum % 36)) % 36]!
}

// Refusals are in plain words for the customer.
export function checkBilling(input: {
  stateCode: string
  gstin?: string | null
  legalName?: string | null
  address?: string | null
  sez?: boolean
}): Billing {
  if (!stateName(input.stateCode)) {
    throw new PricingError('unknown_state', 'Choose your state from the list.')
  }
  const gstin = blankToNull(input.gstin)?.toUpperCase().replace(/\s+/g, '') ?? null
  if (gstin !== null && (!GSTIN_PATTERN.test(gstin) || gstinCheckDigit(gstin) !== gstin[14])) {
    throw new PricingError(
      'bad_gstin',
      'This GSTIN does not look right. It has 15 letters and digits, like 29ABCDE1234F1ZW.',
    )
  }
  if (gstin !== null && gstin.slice(0, 2) !== input.stateCode) {
    throw new PricingError(
      'gstin_other_state',
      `This GSTIN is registered in another state. Choose ${stateName(gstin.slice(0, 2)) ?? 'the state it is registered in'}, or check the GSTIN.`,
    )
  }
  const sez = input.sez === true
  if (sez && gstin === null) {
    throw new PricingError('sez_needs_gstin', 'A SEZ unit or developer has its own GSTIN. Add it.')
  }
  const legalName = blankToNull(input.legalName)
  const address = blankToNull(input.address)
  if (!printable(`${legalName ?? ''}${address ?? ''}`)) {
    throw new PricingError('bad_characters', 'Write the name and address for the invoice in English letters.')
  }
  if (address && address.split('\n').length > ADDRESS_LINES) {
    throw new PricingError('address_too_long', `Keep the billing address to ${ADDRESS_LINES} lines or fewer.`)
  }
  if (gstin !== null && (!legalName || !address)) {
    throw new PricingError(
      'gstin_needs_details',
      'With a GSTIN, add the name and billing address registered with it.',
    )
  }
  return { stateCode: input.stateCode, gstin, legalName, address, sez }
}

export interface TaxSplit {
  kind: 'cgst_sgst' | 'igst'
  cgstInrMicros: bigint
  sgstInrMicros: bigint
  igstInrMicros: bigint
}

const PAISE = 10_000n

// The tax already charged, split by the place of supply: the customer's state the same as the seller's is CGST and
// SGST, half each (an odd paisa goes to CGST, so the two always add up to the tax charged); any other state is IGST,
// and so is a supply to a Special Economic Zone, wherever the zone is (IGST Act section 7(5)(b)).
export function splitTax(
  gstInrMicros: bigint,
  sellerState: string,
  supplyState: string,
  sez = false,
): TaxSplit {
  if (sez || sellerState !== supplyState) {
    return { kind: 'igst', cgstInrMicros: 0n, sgstInrMicros: 0n, igstInrMicros: gstInrMicros }
  }
  const paise = gstInrMicros / PAISE
  const cgst = ((paise + 1n) / 2n) * PAISE
  return { kind: 'cgst_sgst', cgstInrMicros: cgst, sgstInrMicros: gstInrMicros - cgst, igstInrMicros: 0n }
}

// "9" for 18%, "2.5" for 5%.
export const halfRate = (gstPercent: number): string => String(gstPercent / 2)
