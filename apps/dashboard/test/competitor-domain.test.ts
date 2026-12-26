import { describe, expect, it } from 'vitest'
import { competitorDomain } from '../src/screens/competitor-domain'

// The same cases as the shared package's report-schema test (the dashboard keeps its own copy, R33).
describe('competitorDomain', () => {
  it('cuts a pasted address down to a bare domain', () => {
    expect(competitorDomain('https://www.juvilit.com/')).toBe('juvilit.com')
    expect(competitorDomain('https://www.dyrect.co/')).toBe('dyrect.co')
    expect(competitorDomain('https://www.claimlane.com')).toBe('claimlane.com')
    expect(competitorDomain('HTTP://WWW.Example.com:8080/a/b?x=1#y')).toBe('example.com')
    expect(competitorDomain('user@site.com')).toBe('site.com')
    expect(competitorDomain('https://user:pw@www.a.com:81/p')).toBe('a.com')
    expect(competitorDomain('  Rival.IN  ')).toBe('rival.in')
    expect(competitorDomain('a.com/x')).toBe('a.com')
    expect(competitorDomain('b.co.in')).toBe('b.co.in')
  })

  it('leaves what is not a domain to be refused by the core', () => {
    expect(competitorDomain('not a domain')).toBe('not a domain')
    expect(competitorDomain('')).toBe('')
    expect(competitorDomain('https://')).toBe('')
  })
})
