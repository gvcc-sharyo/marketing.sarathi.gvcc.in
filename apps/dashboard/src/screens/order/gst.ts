// The GST details the pay screen and the invoice list ask for (owner ruling R243). The dashboard does not depend on
// the core (R33): this is its own copy of the GSTIN check and the tax split in apps/core/src/payments/gst.ts. Keep the
// two in step; the core checks again and is the authority.

export interface GstState {
  code: string
  name: string
}

export interface BillingDraft {
  stateCode: string
  gstin: string
  legalName: string
  address: string
  sez: boolean
}

export const emptyBilling = (): BillingDraft => ({
  stateCode: '',
  gstin: '',
  legalName: '',
  address: '',
  sez: false,
})

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

// The 15th character of a GSTIN is a check digit over the other fourteen (mod 36, weights 1 and 2 in turn), so a
// mistyped number is caught before it reaches an invoice.
const GSTIN_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
function gstinCheckDigit(gstin: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_DIGITS.indexOf(gstin[i] ?? '0') * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return GSTIN_DIGITS[(36 - (sum % 36)) % 36]!
}

export const normalGstin = (gstin: string): string => gstin.toUpperCase().replace(/\s+/g, '')

// What is wrong with the details, in the core's words, or null when they can be sent.
export function billingProblem(billing: BillingDraft, states: GstState[]): string | null {
  if (!states.some((s) => s.code === billing.stateCode)) return 'Choose your state from the list.'
  const gstin = normalGstin(billing.gstin)
  if (gstin === '') return billing.sez ? 'A SEZ unit or developer has its own GSTIN. Add it.' : null
  if (!GSTIN_PATTERN.test(gstin) || gstinCheckDigit(gstin) !== gstin[14]) {
    return 'This GSTIN does not look right. It has 15 letters and digits, like 29ABCDE1234F1ZW.'
  }
  if (gstin.slice(0, 2) !== billing.stateCode) {
    const name = states.find((s) => s.code === gstin.slice(0, 2))?.name
    return `This GSTIN is registered in another state. Choose ${name ?? 'the state it is registered in'}, or check the GSTIN.`
  }
  if (!billing.legalName.trim() || !billing.address.trim()) {
    return 'With a GSTIN, add the name and billing address registered with it.'
  }
  return null
}

// The words the server takes: the optional details only when filled in.
export function billingBody(billing: BillingDraft): {
  stateCode: string
  gstin?: string
  legalName?: string
  address?: string
  sez?: boolean
} {
  const gstin = normalGstin(billing.gstin)
  return {
    stateCode: billing.stateCode,
    ...(gstin ? { gstin } : {}),
    ...(billing.legalName.trim() ? { legalName: billing.legalName.trim() } : {}),
    ...(billing.address.trim() ? { address: billing.address.trim() } : {}),
    ...(billing.sez ? { sez: true } : {}),
  }
}

const PAISE = 10_000n

// The tax split the server will make: CGST and SGST, half each (an odd paisa to CGST), in the seller's state; IGST
// in any other, and for a Special Economic Zone wherever it is.
export function splitTax(
  gst: bigint,
  sellerState: string,
  supplyState: string,
  sez = false,
): { kind: 'cgst_sgst' | 'igst'; cgst: bigint; sgst: bigint; igst: bigint } {
  if (sez || sellerState !== supplyState) return { kind: 'igst', cgst: 0n, sgst: 0n, igst: gst }
  const cgst = ((gst / PAISE + 1n) / 2n) * PAISE
  return { kind: 'cgst_sgst', cgst, sgst: gst - cgst, igst: 0n }
}
