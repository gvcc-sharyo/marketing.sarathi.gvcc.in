import { AI_CRAWLERS } from '@mkt/shared'

interface Rule {
  allow: boolean
  pattern: string
}
interface Group {
  agents: string[]
  rules: Rule[]
}

export interface Robots {
  present: boolean
  // Everyone is told to stay away from the whole site.
  blocksSite: boolean
  // We are (the section that names us, or else the one for everyone).
  blockedForUs: boolean
  // The AI crawlers a section names and blocks entirely.
  blocksAiCrawlers: string[]
  sitemaps: string[]
  // May we fetch this path?
  allows(path: string): boolean
}

// robots.txt pattern against a path: "*" is any run of characters and a trailing "$" anchors the end. Matched
// segment by segment from the left, so a pattern full of stars cannot make it slow.
function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$')
  const segments = (anchored ? pattern.slice(0, -1) : pattern).split('*')
  const first = segments[0]!
  if (!path.startsWith(first)) return false
  if (segments.length === 1) return anchored ? path === first : true
  let at = first.length
  for (const segment of segments.slice(1, -1)) {
    const found = path.indexOf(segment, at)
    if (found === -1) return false
    at = found + segment.length
  }
  const last = segments[segments.length - 1]!
  if (!anchored) return path.indexOf(last, at) !== -1
  return path.length - last.length >= at && path.endsWith(last)
}

// The longest matching pattern wins; on a tie, Allow wins. No match means allowed.
function decide(rules: Rule[], path: string): boolean {
  let best: Rule | null = null
  for (const rule of rules) {
    if (!patternMatches(rule.pattern, path)) continue
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow)
    )
      best = rule
  }
  return best ? best.allow : true
}

export function parseRobots(text: string | null, agent: string): Robots {
  if (text === null) {
    return {
      present: false,
      blocksSite: false,
      blockedForUs: false,
      blocksAiCrawlers: [],
      sitemaps: [],
      allows: () => true,
    }
  }
  const groups: Group[] = []
  const sitemaps: string[] = []
  let current: Group | null = null
  let collecting = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const field = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (field === 'user-agent') {
      if (!current || !collecting) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      collecting = true
    } else if (field === 'allow' || field === 'disallow') {
      collecting = false
      if (current && value !== '') current.rules.push({ allow: field === 'allow', pattern: value })
    } else if (field === 'sitemap') {
      if (value) sitemaps.push(value)
    }
  }
  const mine = agent.toLowerCase()
  const rulesFor = (token: string, fallbackToAll: boolean): Rule[] => {
    const named = groups.filter((g) => g.agents.some((a) => a !== '*' && token.includes(a)))
    const chosen = named.length > 0 || !fallbackToAll ? named : groups.filter((g) => g.agents.includes('*'))
    return chosen.flatMap((g) => g.rules)
  }
  const everyone = groups.filter((g) => g.agents.includes('*')).flatMap((g) => g.rules)
  const ours = rulesFor(mine, true)
  const blocksAiCrawlers = AI_CRAWLERS.filter((bot) => {
    const named = groups.filter((g) => g.agents.includes(bot.toLowerCase())).flatMap((g) => g.rules)
    return named.length > 0 && !decide(named, '/')
  })
  return {
    present: true,
    blocksSite: !decide(everyone, '/'),
    blockedForUs: !decide(ours, '/'),
    blocksAiCrawlers: [...blocksAiCrawlers],
    sitemaps,
    allows: (path) => decide(ours, path),
  }
}
