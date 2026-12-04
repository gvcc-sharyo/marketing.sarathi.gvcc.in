export type PostColours = { background: string; text: string; accent: string }
export const DEFAULT_POST_COLOURS: PostColours = { background: '#14213d', text: '#ffffff', accent: '#fca311' }

const SIZE = 1080
const MARGIN = 90
const HEADLINE_SIZE = 76
const SUBLINE_SIZE = 40
const NAME_SIZE = 34
// A simple width rule: a character of these sans fonts is about this much of the font size wide.
const CHAR_WIDTH = 0.56
const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/

const escapeXml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] ?? c,
  )

// Control characters XML 1.0 cannot carry are dropped.
// eslint-disable-next-line no-control-regex
const stripUnsafe = (text: string): string => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')

// Words on lines of at most `max` characters; a word longer than a line is cut.
function wrap(text: string, max: number): string[] {
  const lines: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter((w) => w !== '')) {
    while (word.length > max) {
      if (line !== '') lines.push(line)
      lines.push(word.slice(0, max))
      line = ''
      word = word.slice(max)
    }
    if (line === '') line = word
    else if (line.length + 1 + word.length <= max) line += ' ' + word
    else {
      lines.push(line)
      line = word
    }
  }
  if (line !== '') lines.push(line)
  return lines
}

const colour = (value: string | undefined, fallback: string): string =>
  value !== undefined && HEX_COLOUR.test(value) ? value : fallback

// The post's picture: a 1080 by 1080 SVG of the headline, the subline and the brand's name on the brand's
// colours. Code builds it from text only: no font, image or link is fetched, and every text is escaped.
export function renderPostSvg(input: {
  headline: string
  subline?: string | null
  brandName: string
  colours?: Partial<PostColours> | null
}): string {
  const colours = {
    background: colour(input.colours?.background, DEFAULT_POST_COLOURS.background),
    text: colour(input.colours?.text, DEFAULT_POST_COLOURS.text),
    accent: colour(input.colours?.accent, DEFAULT_POST_COLOURS.accent),
  }
  const width = SIZE - 2 * MARGIN
  const perLine = (size: number) => Math.floor(width / (size * CHAR_WIDTH))
  const headline = wrap(stripUnsafe(input.headline), perLine(HEADLINE_SIZE))
  const subline = wrap(stripUnsafe(input.subline ?? ''), perLine(SUBLINE_SIZE))
  const family = 'Helvetica, Arial, sans-serif'
  const lineHeight = (size: number) => Math.round(size * 1.25)

  const texts: string[] = []
  let y = 260
  for (const line of headline) {
    texts.push(
      `<text x="${MARGIN}" y="${y}" font-size="${HEADLINE_SIZE}" font-weight="700" fill="${colours.text}">${escapeXml(line)}</text>`,
    )
    y += lineHeight(HEADLINE_SIZE)
  }
  y += 30
  for (const line of subline) {
    texts.push(
      `<text x="${MARGIN}" y="${y}" font-size="${SUBLINE_SIZE}" fill="${colours.text}" fill-opacity="0.85">${escapeXml(line)}</text>`,
    )
    y += lineHeight(SUBLINE_SIZE)
  }
  const name = escapeXml(stripUnsafe(input.brandName).slice(0, 60))
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" font-family="${family}">`,
    `<rect width="${SIZE}" height="${SIZE}" fill="${colours.background}"/>`,
    `<rect x="${MARGIN}" y="150" width="120" height="12" fill="${colours.accent}"/>`,
    ...texts,
    `<rect x="${MARGIN}" y="${SIZE - 130}" width="${width}" height="4" fill="${colours.accent}"/>`,
    `<text x="${MARGIN}" y="${SIZE - 70}" font-size="${NAME_SIZE}" font-weight="600" fill="${colours.accent}">${name}</text>`,
    `</svg>`,
  ].join('\n')
}
