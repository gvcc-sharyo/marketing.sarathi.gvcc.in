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

const channel = (hex: string, at: number): number => {
  const v = parseInt(hex.slice(at, at + 2), 16) / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const luminance = (hex: string): number =>
  0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)

// The WCAG contrast ratio of two #rrggbb colours: 1 (the same) to 21 (black on white).
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

// Plain words about three colours the owner typed, or null when they will do: each must be #rrggbb, and the text
// must read on the background (WCAG 4.5) and the accent, which the brand name is drawn in, must stand out from it
// (WCAG 3 for large text, R83).
export function coloursProblem(c: PostColours): string | null {
  for (const [name, value] of [
    ['background', c.background],
    ['text', c.text],
    ['accent', c.accent],
  ] as const)
    if (typeof value !== 'string' || !HEX_COLOUR.test(value))
      return `The ${name} colour must be written like #14213d (a # and six letters or digits).`
  if (contrastRatio(c.text, c.background) < 4.5)
    return 'The text would be hard to read on that background. Choose a lighter text on a dark background, or the other way round.'
  if (contrastRatio(c.accent, c.background) < 3)
    return 'The accent colour would be hard to see on that background, and the brand name is drawn in it. Choose an accent that stands out more.'
  return null
}

// A photo may be this long once encoded, or it is ignored (the picture stays small enough to travel with the post).
export const PHOTO_MAX_BASE64 = 400_000
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png'])

// The post's picture: a 1080 by 1080 SVG of the headline, the subline and the brand's name on the brand's
// colours. Code builds it from text only: no font, image or link is fetched, and every text is escaped.
export function renderPostSvg(input: {
  headline: string
  subline?: string | null
  brandName: string
  colours?: Partial<PostColours> | null
  // With a photo the picture holds it on the top 60 percent and the headline on a band below. Nothing is fetched:
  // the photo travels inside the picture as a data address.
  photo?: { mediaType: 'image/jpeg' | 'image/png'; base64: string } | null
}): string {
  const colours = {
    background: colour(input.colours?.background, DEFAULT_POST_COLOURS.background),
    text: colour(input.colours?.text, DEFAULT_POST_COLOURS.text),
    accent: colour(input.colours?.accent, DEFAULT_POST_COLOURS.accent),
  }
  const width = SIZE - 2 * MARGIN
  const photo = input.photo
  if (
    photo !== null &&
    photo !== undefined &&
    PHOTO_TYPES.has(photo.mediaType) &&
    photo.base64.length <= PHOTO_MAX_BASE64 &&
    BASE64.test(photo.base64)
  )
    return renderWithPhoto(input, colours, photo)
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

// The photo template: the photo fills the top 60 percent (cropped to fit), the headline sits on a solid band of the
// background colour below it, with the brand's name at the foot.
function renderWithPhoto(
  input: { headline: string; subline?: string | null; brandName: string },
  colours: PostColours,
  photo: { mediaType: string; base64: string },
): string {
  const photoHeight = Math.round(SIZE * 0.6)
  const headlineSize = 52
  const sublineSize = 30
  const width = SIZE - 2 * MARGIN
  const perLine = (size: number) => Math.floor(width / (size * CHAR_WIDTH))
  const headline = wrap(stripUnsafe(input.headline), perLine(headlineSize)).slice(0, 3)
  const subline = wrap(stripUnsafe(input.subline ?? ''), perLine(sublineSize)).slice(0, 2)
  const texts: string[] = []
  let y = photoHeight + 94
  for (const line of headline) {
    texts.push(
      `<text x="${MARGIN}" y="${y}" font-size="${headlineSize}" font-weight="700" fill="${colours.text}">${escapeXml(line)}</text>`,
    )
    y += 65
  }
  y += 5
  for (const line of subline) {
    texts.push(
      `<text x="${MARGIN}" y="${y}" font-size="${sublineSize}" fill="${colours.text}" fill-opacity="0.85">${escapeXml(line)}</text>`,
    )
    y += 36
  }
  const name = escapeXml(stripUnsafe(input.brandName).slice(0, 60))
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" font-family="Helvetica, Arial, sans-serif">`,
    `<rect width="${SIZE}" height="${SIZE}" fill="${colours.background}"/>`,
    `<image x="0" y="0" width="${SIZE}" height="${photoHeight}" preserveAspectRatio="xMidYMid slice" href="data:${photo.mediaType};base64,${photo.base64}"/>`,
    `<rect x="${MARGIN}" y="${photoHeight + 30}" width="120" height="12" fill="${colours.accent}"/>`,
    ...texts,
    `<rect x="${MARGIN}" y="${SIZE - 90}" width="${width}" height="4" fill="${colours.accent}"/>`,
    `<text x="${MARGIN}" y="${SIZE - 40}" font-size="${NAME_SIZE}" font-weight="600" fill="${colours.accent}">${name}</text>`,
    `</svg>`,
  ].join('\n')
}
