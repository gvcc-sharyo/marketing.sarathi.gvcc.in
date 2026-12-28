import { RULES } from './rules.ts'
import type { ExplainOutput, Finding } from './schema.ts'

// A promise about results: ranking and its forms, guarantees, "first page", "page one", "top of Google",
// "number one" and "#1", and a promise of traffic.
const FORBIDDEN =
  /(?:\b(?:out)?rank\w*|\bguarantee\w*|\b(?:first|front) page\b|\bpage (?:one|1)\b|\btop of (?:google|the (?:search|results|page))|\bnumber (?:one|1)\b|\btraffic will\b|#\s?1\b)/i
const NUMBER = /\d[\d,]*(?:\.\d+)?/g

export const numbersIn = (text: string): string[] =>
  (text.match(NUMBER) ?? []).map((n) => n.replace(/,/g, '').replace(/\.0+$/, ''))

export interface NumberSource {
  score: number | null
  pagesRead: number
  findings: Finding[]
  named: number
  cited: number
  asked: number
}

// Every number the explainer is allowed to write: the ones it was handed as data.
export function collectMeasuredNumbers(src: NumberSource): ReadonlySet<string> {
  const set = new Set<string>(['100'])
  const add = (n: number | null): void => {
    if (n !== null) set.add(String(n))
  }
  add(src.score)
  add(src.pagesRead)
  add(src.named)
  add(src.cited)
  add(src.asked)
  add(src.findings.length)
  for (const f of src.findings) {
    for (const n of numbersIn(f.title)) set.add(n)
    if (typeof f.evidence.value === 'number') add(f.evidence.value)
    add(f.evidence.urls.length)
  }
  return set
}

// Returns the reasons the explanation is refused; an empty list means it is accepted.
export function checkExplanation(
  output: ExplainOutput,
  findings: Finding[],
  measured: ReadonlySet<string>,
): string[] {
  const problems: string[] = []
  const known = new Set(findings.map((f) => f.id))
  const given = new Set(output.findings.map((f) => f.id))
  for (const id of given) if (!known.has(id)) problems.push(`unknown finding id ${id}`)
  for (const id of known) if (!given.has(id)) problems.push(`finding ${id} is not explained`)
  const texts = [output.summary, ...output.findings.flatMap((f) => [f.meaning, f.action])]
  for (const t of texts) {
    if (FORBIDDEN.test(t)) problems.push(`forbidden word in: ${t.slice(0, 60)}`)
    for (const n of numbersIn(t)) if (!measured.has(n)) problems.push(`number ${n} was not measured`)
  }
  return problems
}

const ACTIONS: Record<string, string> = {
  https_missing: 'Ask your web host to send every visitor to the https version.',
  robots_blocks_site: 'Remove the line in robots.txt that blocks the whole site.',
  home_title_missing: 'Add a short, clear title to the home page.',
  foreign_redirect: 'Check that the address you gave is the one visitors should land on.',
  ai_crawlers_blocked: 'Allow the AI crawlers in robots.txt if you want AI assistants to read the site.',
  titles_missing_or_duplicate: 'Give each page its own title.',
  descriptions_missing: 'Write a one-sentence description for each page.',
  main_heading_wrong: 'Give each page exactly one main heading.',
  broken_internal_links: 'Fix or remove the links that lead to missing pages.',
  ai_cannot_read_pages:
    'Ask your web developer to make the page text appear in the page itself (server-side rendering or a static version).',
  no_structured_data:
    'Add structured data that says what the business is and where it is, so search engines show it correctly.',
  no_sitemap: 'Publish a sitemap listing your pages.',
  no_viewport: 'Add the viewport tag so pages fit phone screens.',
  images_without_alt: 'Describe each image in a few words.',
  canonical_missing: 'Add a canonical link to each page.',
  title_length: 'Keep each title short, clear and different from the others.',
  description_length: 'Keep each description to a sentence or two.',
  // Kept so a stored report that still has this finding reads in plain words; it is no longer produced.
  no_llms_txt: 'An llms.txt file is optional: no major AI service has confirmed that it reads it.',
  speed_slow:
    'Ask your web developer to make the home page lighter for phones: smaller pictures, fewer add-ons and scripts, and what a visitor sees first loaded first.',
  speed_needs_work:
    'Ask your web developer to make the home page lighter for phones: smaller pictures and fewer add-ons and scripts.',
  speed_main_part_slow:
    'Ask your web developer to shrink the main picture of the home page for phones and to load it before anything else.',
  speed_page_jumps:
    'Ask your web developer to keep room for pictures, banners and pop-ups before they load, so nothing pushes the page down.',
  speed_heavy_scripts:
    'Ask your web developer to remove add-ons and scripts the home page does not need, and to load the rest after the page shows.',
}

// Findings whose meaning and action are always these fixed words, whatever the explainer wrote for them: the
// phone-speed findings, so the advice handed to a web developer is the same every month and never a promise.
const FIXED_WORDS = new Set([
  'speed_slow',
  'speed_needs_work',
  'speed_main_part_slow',
  'speed_page_jumps',
  'speed_heavy_scripts',
])

export function withFixedWords(output: ExplainOutput): ExplainOutput {
  const reasons = new Map(RULES.map((r) => [r.id, r.reason]))
  return {
    ...output,
    findings: output.findings.map((f) =>
      FIXED_WORDS.has(f.id)
        ? { id: f.id, meaning: reasons.get(f.id) ?? f.meaning, action: ACTIONS[f.id] ?? f.action }
        : f,
    ),
  }
}

// The fixed text used when the model's wording fails the check twice, so a report is never blocked by wording.
export function templateExplanation(findings: Finding[]): ExplainOutput {
  const reasons = new Map(RULES.map((r) => [r.id, r.reason]))
  const n = findings.length
  return {
    summary:
      n === 0
        ? 'We found nothing to fix in what we measured.'
        : `We found ${n} ${n === 1 ? 'thing' : 'things'} to fix. The ones marked High matter most, so start there.`,
    findings: findings.map((f) => ({
      id: f.id,
      meaning: reasons.get(f.id) ?? 'This affects how easily your site is found.',
      action: ACTIONS[f.id] ?? 'Fix this, then run the check again.',
    })),
  }
}
