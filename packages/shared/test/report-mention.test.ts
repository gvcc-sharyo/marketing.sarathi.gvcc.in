import { describe, expect, it } from 'vitest'
import { detectMention } from '../src/index.ts'

const base = {
  answer: '',
  sources: [] as string[],
  names: ['Aztek'],
  domain: 'aztek.global',
  competitors: [] as string[],
}
const run = (over: Partial<typeof base>) => detectMention({ ...base, ...over })

describe('detectMention: named', () => {
  it('matches the business name as whole words, any case', () => {
    expect(run({ answer: 'Many people pick the aztek shop for PPF.' }).named).toBe(true)
  })

  it('does not match inside a longer word', () => {
    expect(run({ names: ['Basket'], answer: 'Baskets are woven by hand.' }).named).toBe(false)
    expect(run({ names: ['Basket'], answer: 'The Basket shop is nice.' }).named).toBe(true)
  })

  it('matches an alternate name typed in another script', () => {
    expect(run({ names: ['Aztek', 'अज़टेक'], answer: 'लोग अज़टेक को पसंद करते हैं।' }).named).toBe(true)
  })

  it('matches the domain, with www and with a path', () => {
    expect(run({ answer: 'See www.aztek.global/products for details.' }).named).toBe(true)
    expect(run({ answer: 'Visit aztek.global.' }).named).toBe(true)
  })

  it('does not match a look-alike domain', () => {
    expect(run({ names: ['Nobody'], answer: 'Try aztek.global.example for a copy.' }).named).toBe(false)
    expect(run({ names: ['Nobody'], answer: 'Try notaztek.global for a copy.' }).named).toBe(false)
  })

  it('stores the sentence it was named in, not the whole answer', () => {
    const r = run({ answer: 'There are many shops. Aztek is one of them. Others exist too.' })
    expect(r.namedSentence).toBe('Aztek is one of them.')
  })

  it('has no sentence when it is not named', () => {
    const r = run({ answer: 'Nothing relevant here.' })
    expect(r.named).toBe(false)
    expect(r.namedSentence).toBeNull()
  })
})

describe('detectMention: cited', () => {
  it('is cited by the domain or a subdomain, with any path', () => {
    expect(run({ sources: ['https://aztek.global/a/b'] }).cited).toBe(true)
    expect(run({ sources: ['https://www.aztek.global/'] }).cited).toBe(true)
    expect(run({ sources: ['https://shop.aztek.global/x?y=1'] }).cited).toBe(true)
  })

  it('is not cited by a look-alike host', () => {
    expect(run({ sources: ['https://aztek.global.example/'] }).cited).toBe(false)
    expect(run({ sources: ['https://notaztek.global/'] }).cited).toBe(false)
  })

  it('tolerates a source that is not a URL', () => {
    expect(run({ sources: ['not a url', 'https://aztek.global/'] }).cited).toBe(true)
  })
})

describe('detectMention: others', () => {
  it('lists the other cited domains once each, without www', () => {
    const r = run({
      sources: [
        'https://www.other.com/a',
        'https://other.com/b',
        'https://aztek.global/',
        'https://third.org/',
      ],
    })
    expect(r.otherDomains).toEqual(['other.com', 'third.org'])
  })

  it('finds named competitors by domain or by name, and only those the owner gave', () => {
    const r = run({
      competitors: ['rival.in', 'quiet.com'],
      answer: 'Rival is a popular choice. Also see unrelated.com.',
    })
    expect(r.competitorsNamed).toEqual(['rival.in'])
  })
})

describe('detectMention: short names', () => {
  it('ignores a one-letter name, which would match every "a"', () => {
    expect(run({ names: ['Aztek', 'A'], answer: 'A good film is a good buy.' }).named).toBe(false)
  })

  it('matches a short name only with its own capitals (3M, not 3m)', () => {
    expect(run({ names: ['3M'], answer: 'Use 3M film for cars.' }).named).toBe(true)
    expect(run({ names: ['Ax'], answer: 'ax handles are cheap.' }).named).toBe(false)
  })
})
