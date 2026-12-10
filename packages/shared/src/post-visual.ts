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
export const PHOTO_MAX_BASE64 = 2_100_000
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

// The post's picture: a 1080 by 1080 SVG of the headline, the subline and the brand's name on the brand's
// colours. Code builds it from text only: no font, image or link is fetched, and every text is escaped.
export interface PhotoInput {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp'
  base64: string
  width?: number
  height?: number
  // EXIF orientation 1 to 8; 5 to 8 show the photo turned a quarter, so its width and height trade places.
  orientation?: number
}

export function renderPostSvg(input: {
  headline: string
  subline?: string | null
  brandName: string
  colours?: Partial<PostColours> | null
  // With a photo the picture holds it on the top 60 percent and the headline on a band below. Nothing is fetched:
  // the photo travels inside the picture as a data address.
  // With its pixel size and EXIF orientation the photo is cropped to the area above the band by the template itself.
  photo?: PhotoInput | null
  // The frame of a picture made on a photo: square, or 4:5 for a portrait post (Instagram).
  aspect?: 'square' | 'portrait'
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
    return renderWithPhoto(input, colours, photo, input.aspect === 'portrait' ? 1350 : SIZE)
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

// A finished picture (made elsewhere, with its words already in it) may be this long once encoded: 3 MB of file.
export const FINISHED_MAX_BASE64 = 4_300_000

// The finished picture, used exactly as it is: it covers the whole frame (cropped like CSS cover when its ratio is
// not the frame's; the frame itself clips what overflows) and nothing is drawn over it: no band, no fade, no line, no text. It travels inside the SVG as a data address.
export function renderFinishedSvg(input: {
  mediaType: PhotoInput['mediaType']
  base64: string
  width?: number
  height?: number
  orientation?: number
  aspect?: 'square' | 'portrait'
}): string {
  if (
    !PHOTO_TYPES.has(input.mediaType) ||
    input.base64.length > FINISHED_MAX_BASE64 ||
    !BASE64.test(input.base64)
  )
    throw new Error('not a picture that can be used')
  const height = input.aspect === 'portrait' ? 1350 : SIZE
  const cover = coverBox(input, SIZE, height)
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${height}" viewBox="0 0 ${SIZE} ${height}">`,
    `<image ${cover.x} ${cover.y} ${cover.w} ${cover.h} preserveAspectRatio="xMidYMid slice" href="data:${input.mediaType};base64,${input.base64}"/>`,
    `</svg>`,
  ].join('\n')
}

const FADE = 70

// Where the photo goes so that it covers the area above the band (like CSS cover): its box keeps the ratio of the
// photo as it is shown, which for EXIF orientations 5 to 8 is the stored width and height traded. Without a size the
// box is the whole area and the renderer crops by `slice`.
export function coverBox(
  photo: { width?: number; height?: number; orientation?: number },
  areaWidth: number,
  areaHeight: number,
): { x: string; y: string; w: string; h: string } {
  const turned = (photo.orientation ?? 1) >= 5 && (photo.orientation ?? 1) <= 8
  const sw = turned ? photo.height : photo.width
  const sh = turned ? photo.width : photo.height
  if (!sw || !sh || sw < 1 || sh < 1)
    return { x: 'x="0"', y: 'y="0"', w: `width="${areaWidth}"`, h: `height="${areaHeight}"` }
  const scale = Math.max(areaWidth / sw, areaHeight / sh)
  const w = Math.round(sw * scale)
  const h = Math.round(sh * scale)
  return {
    x: `x="${Math.round((areaWidth - w) / 2)}"`,
    y: `y="${Math.round((areaHeight - h) / 2)}"`,
    w: `width="${w}"`,
    h: `height="${h}"`,
  }
}

// The photo template: the photo covers the area above the band (cropped to fit its ratio), and the words sit on a solid
// band of the background colour at the foot, with a short fade at the photo's lower edge so it meets the band softly. The text colour is
// read on that band (the colours were checked for it), never on the photo. The brand's name is small, in the accent.
function renderWithPhoto(
  input: { headline: string; subline?: string | null; brandName: string },
  colours: PostColours,
  photo: PhotoInput,
  height: number,
): string {
  const headlineSize = 56
  const sublineSize = 32
  const nameSize = 30
  const width = SIZE - 2 * MARGIN
  const perLine = (size: number) => Math.floor(width / (size * CHAR_WIDTH))
  const headline = wrap(stripUnsafe(input.headline), perLine(headlineSize)).slice(0, 3)
  const subline = wrap(stripUnsafe(input.subline ?? ''), perLine(sublineSize)).slice(0, 2)
  const headlineEnd = 100 + (headline.length - 1) * 70
  const sublineEnd = subline.length === 0 ? headlineEnd : headlineEnd + 52 + (subline.length - 1) * 40
  const nameAt = sublineEnd + 64
  const bandHeight = nameAt + 36
  const top = height - bandHeight
  const texts: string[] = []
  headline.forEach((line, i) =>
    texts.push(
      `<text x="${MARGIN}" y="${top + 100 + i * 70}" font-size="${headlineSize}" font-weight="700" fill="${colours.text}">${escapeXml(line)}</text>`,
    ),
  )
  subline.forEach((line, i) =>
    texts.push(
      `<text x="${MARGIN}" y="${top + headlineEnd + 52 + i * 40}" font-size="${sublineSize}" fill="${colours.text}" fill-opacity="0.9">${escapeXml(line)}</text>`,
    ),
  )
  const name = escapeXml(stripUnsafe(input.brandName).slice(0, 60))
  const cover = coverBox(photo, SIZE, top)
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${height}" viewBox="0 0 ${SIZE} ${height}" font-family="Helvetica, Arial, sans-serif">`,
    `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${colours.background}" stop-opacity="0"/><stop offset="1" stop-color="${colours.background}" stop-opacity="1"/></linearGradient></defs>`,
    `<rect width="${SIZE}" height="${height}" fill="${colours.background}"/>`,
    `<clipPath id="above"><rect x="0" y="0" width="${SIZE}" height="${top}"/></clipPath>`,
    `<image clip-path="url(#above)" ${cover.x} ${cover.y} ${cover.w} ${cover.h} preserveAspectRatio="xMidYMid slice" href="data:${photo.mediaType};base64,${photo.base64}"/>`,
    `<rect x="0" y="${top - FADE}" width="${SIZE}" height="${FADE}" fill="url(#fade)"/>`,
    `<rect x="0" y="${top}" width="${SIZE}" height="${bandHeight}" fill="${colours.background}"/>`,
    `<rect x="${MARGIN}" y="${top + 36}" width="120" height="10" fill="${colours.accent}"/>`,
    ...texts,
    `<text x="${MARGIN}" y="${top + nameAt}" font-size="${nameSize}" font-weight="600" fill="${colours.accent}">${name}</text>`,
    `</svg>`,
  ].join('\n')
}
