import { describe, expect, it } from 'vitest'
import { creditAt } from '../src/spending/credit.ts'

// The AI credit balance: what was bought, less what was used, oldest first; each purchase lasts 12 months.

const inr = (n: number) => BigInt(n) * 1_000_000n
const at = (day: string) => new Date(`${day}T06:00:00Z`)
const lot = (day: string, n: number) => ({ at: at(day), amountInrMicros: inr(n) })
// The last moment of that day in India.
const endOf = (day: string) => new Date(`${day}T18:29:59.999Z`)

describe('the AI credit balance', () => {
  it('is what was bought less what was used, over any number of months', () => {
    const c = creditAt(
      [lot('2026-01-10', 1000)],
      [lot('2026-02-01', 400), lot('2026-03-01', 400)],
      at('2026-04-01'),
    )
    expect(c.balanceInrMicros).toBe(inr(200))
    expect(c.addedInrMicros).toBe(inr(1000))
    expect(c.expires).toEqual({ at: endOf('2027-01-10'), amountInrMicros: inr(200) })
  })

  it('uses the oldest credit first, so a top up is what remains', () => {
    const c = creditAt(
      [lot('2026-03-01', 3000), lot('2026-01-10', 1000)],
      [lot('2026-04-01', 1500)],
      at('2026-05-01'),
    )
    expect(c.balanceInrMicros).toBe(inr(2500))
    expect(c.expires).toEqual({ at: endOf('2027-03-01'), amountInrMicros: inr(2500) })
  })

  it('loses what is left of a purchase after 12 months, and keeps the newer one', () => {
    const lots = [lot('2026-01-10', 1000), lot('2026-06-01', 3000)]
    const uses = [lot('2026-07-01', 100)]
    expect(creditAt(lots, uses, at('2027-01-09')).balanceInrMicros).toBe(inr(3900))
    const later = creditAt(lots, uses, at('2027-01-11'))
    expect(later.balanceInrMicros).toBe(inr(3000))
    expect(later.addedInrMicros).toBe(inr(3000))
    expect(creditAt(lots, uses, at('2027-07-01'))).toEqual({
      balanceInrMicros: 0n,
      addedInrMicros: 0n,
      expires: null,
    })
  })

  it('never goes below nothing, and use from before a top up is not taken out of it', () => {
    const c = creditAt(
      [lot('2026-01-10', 100), lot('2026-03-01', 1000)],
      [lot('2026-02-01', 900)],
      at('2026-04-01'),
    )
    expect(c.balanceInrMicros).toBe(inr(1000))
    expect(creditAt([], [lot('2026-02-01', 10)], at('2026-04-01')).balanceInrMicros).toBe(0n)
  })

  it('lasts to the end of the day, in India, a year after it was added', () => {
    const lots = [lot('2026-01-10', 1000)]
    expect(creditAt(lots, [], new Date('2027-01-10T18:00:00Z')).balanceInrMicros).toBe(inr(1000))
    expect(creditAt(lots, [], new Date('2027-01-10T18:31:00Z')).balanceInrMicros).toBe(0n)
  })

  it('does not count a purchase made after the moment asked about, which nothing before it can use', () => {
    const c = creditAt([lot('2026-05-01', 1000)], [], at('2026-04-01'))
    expect(c.balanceInrMicros).toBe(0n)
    expect(c.addedInrMicros).toBe(0n)
  })
})
