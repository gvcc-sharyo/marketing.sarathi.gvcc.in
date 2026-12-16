import { describe, expect, it } from 'vitest'
import { parseRobots } from '../src/report/robots.ts'

const ME = 'MarketingSarathiSiteCheck'

describe('parseRobots', () => {
  it('reads a missing file as everything allowed', () => {
    const r = parseRobots(null, ME)
    expect(r).toMatchObject({ present: false, blocksSite: false, blockedForUs: false, blocksAiCrawlers: [] })
    expect(r.allows('/anything')).toBe(true)
  })

  it('Disallow: / for everyone hides the whole site, including from us', () => {
    const r = parseRobots('User-agent: *\nDisallow: /\n', ME)
    expect(r.blocksSite).toBe(true)
    expect(r.blockedForUs).toBe(true)
  })

  it('a section that names us wins over the section for everyone', () => {
    const r = parseRobots(
      'User-agent: *\nDisallow: /\n\nUser-agent: MarketingSarathiSiteCheck\nAllow: /\n',
      ME,
    )
    expect(r.blocksSite).toBe(true)
    expect(r.blockedForUs).toBe(false)
  })

  it('lists the AI crawlers the file names and blocks, and only those', () => {
    const text =
      'User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /private\n\nUser-agent: *\nDisallow:\n'
    const r = parseRobots(text, ME)
    expect(r.blocksAiCrawlers).toEqual(['GPTBot'])
    expect(r.blocksSite).toBe(false)
  })

  it('does not count the general Disallow: / as an AI crawler block by name', () => {
    expect(parseRobots('User-agent: *\nDisallow: /\n', ME).blocksAiCrawlers).toEqual([])
  })

  it('honours a path rule, comments, wildcards and the longest match', () => {
    const r = parseRobots(
      '# hi\nUser-agent: *\nDisallow: /admin # private\nAllow: /admin/public\nDisallow: /*.pdf$\n',
      ME,
    )
    expect(r.allows('/')).toBe(true)
    expect(r.allows('/admin/x')).toBe(false)
    expect(r.allows('/admin/public/page')).toBe(true)
    expect(r.allows('/files/a.pdf')).toBe(false)
    expect(r.allows('/files/a.pdf.html')).toBe(true)
  })

  it('collects listed sitemaps', () => {
    expect(
      parseRobots('Sitemap: https://example.com/s1.xml\nSitemap: https://example.com/s2.xml\n', ME).sitemaps,
    ).toEqual(['https://example.com/s1.xml', 'https://example.com/s2.xml'])
  })

  it('matches many wildcards in linear time, whatever the pattern and path', () => {
    const r = parseRobots('User-agent: *\nDisallow: /*a*a*a*a*a*a*a*b$\n', ME)
    const started = Date.now()
    expect(r.allows(`/${'a'.repeat(2000)}`)).toBe(true)
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('still reads * and $ the usual way', () => {
    const r = parseRobots('User-agent: *\nDisallow: /private*\nDisallow: /*.pdf$\nAllow: /private/open\n', ME)
    expect(r.allows('/private/x')).toBe(false)
    expect(r.allows('/private/open')).toBe(true)
    expect(r.allows('/a/b.pdf')).toBe(false)
    expect(r.allows('/a/b.pdf?x=1')).toBe(true)
    expect(r.allows('/public')).toBe(true)
  })
})
