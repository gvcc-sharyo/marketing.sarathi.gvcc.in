// Scanning of untrusted HTML without regular expressions that backtrack: a page of nothing but "<" or "<a " must
// cost time in proportion to its size, because the worker does this on the owner's behalf for any site.

const TAG_MAX = 3000

// The opening tags named `name` (`<a href=...>`), in order. A tag that never closes within TAG_MAX characters, or
// before the next "<", is skipped.
export function tagsOf(html: string, name: string, limit = 5000): string[] {
  const lower = html.toLowerCase()
  const needle = `<${name}`
  const out: string[] = []
  let at = 0
  while (out.length < limit) {
    const start = lower.indexOf(needle, at)
    if (start === -1) break
    const after = lower.charCodeAt(start + needle.length)
    // The name must end here: whitespace, ">" or "/" (so "<a" is not "<abbr>").
    const ends = Number.isNaN(after) || after === 62 || after === 47 || after <= 32
    const close = ends ? lower.indexOf('>', start) : -1
    if (close === -1 || close - start > TAG_MAX) {
      at = start + needle.length
      continue
    }
    out.push(html.slice(start, close + 1))
    at = close + 1
  }
  return out
}

// The text of a document with its tags taken out, each replaced by a space.
export function stripTags(html: string): string {
  let out = ''
  let at = 0
  for (;;) {
    const open = html.indexOf('<', at)
    if (open === -1) return out + html.slice(at)
    out += html.slice(at, open) + ' '
    const close = html.indexOf('>', open)
    if (close === -1) return out
    at = close + 1
  }
}
