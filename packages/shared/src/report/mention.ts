const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// A short name of the business (two or three characters) is matched with its own capitals (3M, not 3m).
const wordRe = (name: string, caseSensitive = false): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(name.trim())}(?![\\p{L}\\p{N}])`, caseSensitive ? 'u' : 'iu')

// A domain is mentioned when it is not the tail of a longer word (notaztek.global) and not the head of a longer
// domain (aztek.global.example). A subdomain (shop.aztek.global) is the business's own.
const domainRe = (domain: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}-])${escape(domain)}(?![\\p{L}\\p{N}-])(?!\\.[\\p{L}\\p{N}])`, 'iu')

function hostOf(source: string): string | null {
  try {
    return new URL(source).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

const sentencesOf = (answer: string): string[] =>
  answer
    .split(/(?<=[.!?])\s+|\n+/u)
    .map((s) => s.trim())
    .filter(Boolean)

export interface MentionInput {
  answer: string
  sources: string[]
  names: string[]
  domain: string
  competitors: string[]
}

export interface Mention {
  named: boolean
  namedSentence: string | null
  cited: boolean
  otherDomains: string[]
  competitorsNamed: string[]
}

export function detectMention(input: MentionInput): Mention {
  const domain = input.domain.toLowerCase().replace(/^www\./, '')
  const matchers = [
    // One character is no name: it would match every "a".
    ...input.names.filter((n) => [...n.trim()].length >= 2).map((n) => wordRe(n, [...n.trim()].length < 4)),
    domainRe(domain),
  ]
  const hit = (text: string): boolean => matchers.some((re) => re.test(text))
  const namedSentence = sentencesOf(input.answer).find(hit) ?? null
  const named = namedSentence !== null || hit(input.answer)

  const hosts = input.sources.map(hostOf).filter((h): h is string => h !== null)
  const cited = hosts.some((h) => h === domain || h.endsWith(`.${domain}`))
  const otherDomains = [...new Set(hosts.filter((h) => h !== domain && !h.endsWith(`.${domain}`)))]

  const competitorsNamed = input.competitors.filter((c) => {
    const d = c.toLowerCase().replace(/^www\./, '')
    const label = d.split('.')[0] ?? d
    return (
      domainRe(d).test(input.answer) ||
      (label.length >= 3 && wordRe(label).test(input.answer)) ||
      hosts.some((h) => h === d || h.endsWith(`.${d}`))
    )
  })
  return { named, namedSentence, cited, otherDomains, competitorsNamed }
}
