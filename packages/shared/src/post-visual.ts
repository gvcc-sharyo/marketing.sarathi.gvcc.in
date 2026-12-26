import { BOLD_RUNS, REGULAR_RUNS, type MetricRuns } from './text-metrics.ts'

export type PostColours = { background: string; text: string; accent: string }
export const DEFAULT_POST_COLOURS: PostColours = { background: '#14213d', text: '#ffffff', accent: '#fca311' }

// The picture options code offers, as fixed lists (R130): an owner's comment about the picture can only choose from
// these, so no free text ever reaches the SVG. "brand" and "photo_band" are what a post has always had.
export const POST_BACKGROUNDS = ['brand', 'light', 'accent', 'navy'] as const
export const POST_LAYOUTS = ['photo_band', 'studio', 'split', 'photo_only'] as const
export type PostBackground = (typeof POST_BACKGROUNDS)[number]
export type PostLayout = (typeof POST_LAYOUTS)[number]
export const isPostBackground = (value: unknown): value is PostBackground =>
  typeof value === 'string' && (POST_BACKGROUNDS as readonly string[]).includes(value)
export const isPostLayout = (value: unknown): value is PostLayout =>
  typeof value === 'string' && (POST_LAYOUTS as readonly string[]).includes(value)
// The layouts that need a photo to work with; with none, the text card is drawn (on the chosen background).
export const PHOTO_LAYOUTS: readonly PostLayout[] = ['studio', 'split', 'photo_only']

const SIZE = 1080
const MARGIN = 90
const HEADLINE_SIZE = 76
const SUBLINE_SIZE = 40
const NAME_SIZE = 34
// The words are laid out with the real advance widths of the font that draws them (Liberation Sans, which has the
// metrics of Arial and Helvetica; Noto Sans Devanagari for Hindi), read from the font files by
// tools/font-metrics/generate.mjs (R165). A character the table lacks counts as this much of the font size.
const UNKNOWN_WIDTH = 1
const runWidth = (runs: MetricRuns, code: number): number | undefined => {
  for (const [from, widths] of runs) {
    const w = widths[code - from]
    if (code >= from && w !== undefined) return w < 0 ? undefined : w / 10000
  }
  return undefined
}

// Whether the drawing fonts have a glyph for this character.
export const hasGlyph = (ch: string): boolean => {
  const code = ch.codePointAt(0) ?? 0
  return runWidth(REGULAR_RUNS, code) !== undefined || runWidth(BOLD_RUNS, code) !== undefined
}

// How wide `text` is at `size`, in the same units as `size`.
export function textWidth(text: string, size: number, bold: boolean): number {
  const runs = bold ? BOLD_RUNS : REGULAR_RUNS
  let em = 0
  for (const ch of text) em += runWidth(runs, ch.codePointAt(0) ?? 0) ?? UNKNOWN_WIDTH
  return em * size
}
const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/

export const escapeXml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] ?? c,
  )

// Control characters XML 1.0 cannot carry are dropped.
// eslint-disable-next-line no-control-regex
const UNSAFE = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\uFFFE\\uFFFF]', 'g')
export const stripUnsafe = (text: string): string => text.replace(UNSAFE, '')

// Words on lines at most `max` wide (at `size`, bold or not); a word wider than a line is cut.
export function wrap(text: string, max: number, size: number, bold: boolean): string[] {
  const wide = (t: string) => textWidth(t, size, bold)
  const lines: string[] = []
  let line = ''
  for (let word of text.split(/\s+/).filter((w) => w !== '')) {
    while (wide(word) > max && [...word].length > 1) {
      if (line !== '') lines.push(line)
      line = ''
      let cut = ''
      for (const ch of word) {
        if (cut !== '' && wide(cut + ch) > max) break
        cut += ch
      }
      lines.push(cut)
      word = word.slice(cut.length)
    }
    if (line === '') line = word
    else if (wide(line + ' ' + word) <= max) line += ' ' + word
    else {
      lines.push(line)
      line = word
    }
  }
  if (line !== '') lines.push(line)
  return lines
}

// One line cut to at most `max` wide, with an ellipsis when it was cut.
export function clipLine(text: string, max: number, size: number, bold: boolean): string {
  if (textWidth(text, size, bold) <= max) return text
  let out = ''
  for (const ch of text) {
    if (textWidth(out + ch + '…', size, bold) > max) break
    out += ch
  }
  return out.trimEnd() + '…'
}

const colour = (value: string | undefined, fallback: string): string =>
  value !== undefined && HEX_COLOUR.test(value) ? value : fallback

const channel = (hex: string, at: number): number => {
  const v = parseInt(hex.slice(at, at + 2), 16) / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
export const luminance = (hex: string): number =>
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

const LIGHT = '#f8f6f1'
const NAVY = '#0b1d3a'

// The brand's colours on the chosen background. Text always reads on the background (WCAG 4.5) and the accent, which
// the brand's name is drawn in, stands out from it (WCAG 3), whatever colours the brand has.
export function coloursFor(base: PostColours, background: PostBackground): PostColours {
  if (background === 'light') {
    const text = [base.background, '#111827'].find((c) => contrastRatio(c, LIGHT) >= 7) ?? '#111827'
    return {
      background: LIGHT,
      text,
      accent: contrastRatio(base.accent, LIGHT) >= 3 ? base.accent : '#9a3412',
    }
  }
  if (background === 'accent') {
    const text =
      contrastRatio('#000000', base.accent) >= contrastRatio('#ffffff', base.accent) ? '#000000' : '#ffffff'
    return { background: base.accent, text, accent: text }
  }
  if (background === 'navy')
    return {
      background: NAVY,
      text: '#ffffff',
      accent: contrastRatio(base.accent, NAVY) >= 3 ? base.accent : '#fca311',
    }
  return base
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
  // A cut-out: the file has transparency (its alpha channel), so it is drawn whole on the chosen background, with a
  // shadow, instead of covering the frame. Read from the bytes by `photoHasAlpha`; absent or false is drawn as ever.
  hasAlpha?: boolean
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
  // The owner's picture choices (fixed lists above); absent means the brand's colours and the band at the foot.
  background?: PostBackground | null
  layout?: PostLayout | null
}): string {
  const colours = coloursFor(
    {
      background: colour(input.colours?.background, DEFAULT_POST_COLOURS.background),
      text: colour(input.colours?.text, DEFAULT_POST_COLOURS.text),
      accent: colour(input.colours?.accent, DEFAULT_POST_COLOURS.accent),
    },
    isPostBackground(input.background) ? input.background : 'brand',
  )
  const width = SIZE - 2 * MARGIN
  const photo = input.photo
  if (
    photo !== null &&
    photo !== undefined &&
    PHOTO_TYPES.has(photo.mediaType) &&
    photo.base64.length <= PHOTO_MAX_BASE64 &&
    BASE64.test(photo.base64)
  )
    return renderWithPhoto(
      input,
      colours,
      photo,
      input.aspect === 'portrait' ? 1350 : SIZE,
      isPostLayout(input.layout) ? input.layout : 'photo_band',
    )
  const headline = wrap(stripUnsafe(input.headline), width, HEADLINE_SIZE, true)
  const subline = wrap(stripUnsafe(input.subline ?? ''), width, SUBLINE_SIZE, false)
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
  const name = nameOf(input.brandName, NAME_SIZE, width)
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
  layout: PostLayout,
): string {
  if (layout === 'studio') return renderStudio(input, colours, photo, height)
  if (layout === 'split') return renderSplit(input, colours, photo, height)
  if (layout === 'photo_only') return renderPhotoOnly(input, colours, photo, height)
  const headlineSize = 56
  const sublineSize = 32
  const nameSize = 30
  const width = SIZE - 2 * MARGIN
  const headline = wrap(stripUnsafe(input.headline), width, headlineSize, true).slice(0, 3)
  const subline = wrap(stripUnsafe(input.subline ?? ''), width, sublineSize, false).slice(0, 2)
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
  const name = nameOf(input.brandName, nameSize, width)
  if (photo.hasAlpha === true)
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${height}" viewBox="0 0 ${SIZE} ${height}" font-family="Helvetica, Arial, sans-serif">`,
      `<rect width="${SIZE}" height="${height}" fill="${colours.background}"/>`,
      ...cutoutParts(photo, colours, { x: 0, y: 0, w: SIZE, h: top }),
      `<rect x="0" y="${top}" width="${SIZE}" height="${bandHeight}" fill="${colours.background}"/>`,
      `<rect x="${MARGIN}" y="${top + 36}" width="120" height="10" fill="${colours.accent}"/>`,
      ...texts,
      `<text x="${MARGIN}" y="${top + nameAt}" font-size="${nameSize}" font-weight="600" fill="${colours.accent}">${name}</text>`,
      `</svg>`,
    ].join('\n')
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

type Words = { headline: string; subline?: string | null; brandName: string }
const FAMILY = 'Helvetica, Arial, sans-serif'
const open = (height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${height}" viewBox="0 0 ${SIZE} ${height}" font-family="${FAMILY}">`
// The brand's name, cut to the room it has (bold, as it is drawn).
const nameOf = (brandName: string, size: number, room: number) =>
  escapeXml(clipLine(stripUnsafe(brandName).slice(0, 60), room, size, true))
const imageHref = (photo: PhotoInput) => `href="data:${photo.mediaType};base64,${photo.base64}"`

// ---- A cut-out photo (transparent background): the card's own background shows, the photo is never cropped ----

// The photo as shown (EXIF orientations 5 to 8 trade width and height), fitted whole into `area`: about 80 percent of
// the area's height (and never wider than 95 percent of its width), centred in it.
export function cutoutBox(
  photo: { width?: number; height?: number; orientation?: number },
  area: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number } {
  const turned = (photo.orientation ?? 1) >= 5 && (photo.orientation ?? 1) <= 8
  const sw = turned ? photo.height : photo.width
  const sh = turned ? photo.width : photo.height
  const ratio = sw && sh && sw > 0 && sh > 0 ? sw / sh : 1
  const h = Math.min(area.h * 0.8, (area.w * 0.95) / ratio)
  const w = h * ratio
  return {
    x: Math.round(area.x + (area.w - w) / 2),
    y: Math.round(area.y + (area.h - h) / 2),
    w: Math.round(w),
    h: Math.round(h),
  }
}

// The drawing of a cut-out in `area`: a soft ground shadow at the foot of it (a cut-out usually keeps a little space
// below the product, so the shadow sits a little above the bottom edge of the photo, not on it) and the photo with a soft shadow of its own. On a
// pale background (where a white product would be lost) the photo also gets a thin darker outline.
function cutoutParts(
  photo: PhotoInput,
  colours: PostColours,
  area: { x: number; y: number; w: number; h: number },
): string[] {
  const box = cutoutBox(photo, area)
  const pale = luminance(colours.background) > 0.35
  const defs = [
    `<filter id="lift" x="-20%" y="-10%" width="140%" height="135%" color-interpolation-filters="sRGB">`,
    ...(pale
      ? [
          `<feMorphology in="SourceAlpha" operator="dilate" radius="2.5" result="rim"/>`,
          `<feFlood flood-color="#1f2937" flood-opacity="0.55"/>`,
          `<feComposite in2="rim" operator="in" result="outline"/>`,
        ]
      : []),
    `<feGaussianBlur in="SourceAlpha" stdDeviation="12" result="soft"/>`,
    `<feOffset in="soft" dx="0" dy="10" result="down"/>`,
    `<feFlood flood-color="#000000" flood-opacity="${pale ? 0.35 : 0.5}"/>`,
    `<feComposite in2="down" operator="in" result="shadow"/>`,
    `<feMerge><feMergeNode in="shadow"/>${pale ? '<feMergeNode in="outline"/>' : ''}<feMergeNode in="SourceGraphic"/></feMerge>`,
    `</filter>`,
    `<filter id="ground" x="-30%" y="-200%" width="160%" height="500%"><feGaussianBlur stdDeviation="${Math.max(4, Math.round(box.h * 0.012))}"/></filter>`,
  ].join('')
  return [
    `<defs>${defs}</defs>`,
    `<ellipse cx="${box.x + Math.round(box.w / 2)}" cy="${box.y + Math.round(box.h * 0.92)}" rx="${Math.round(box.w * 0.3)}" ry="${Math.max(6, Math.round(box.h * 0.025))}" fill="#000000" fill-opacity="${pale ? 0.3 : 0.5}" filter="url(#ground)"/>`,
    `<image x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" preserveAspectRatio="xMidYMid meet" filter="url(#lift)" ${imageHref(photo)}/>`,
  ]
}

// Headline on top, the product centred below it like a studio card: the whole photo is shown (never cropped) on a
// soft panel, the brand's name at the foot.
function renderStudio(input: Words, colours: PostColours, photo: PhotoInput, height: number): string {
  const width = SIZE - 2 * MARGIN
  const size = 60
  const lines = wrap(stripUnsafe(input.headline), width, size, true).slice(0, 3)
  const textEnd = 150 + (lines.length - 1) * 72
  const panelY = textEnd + 60
  const panelH = height - panelY - 130
  return [
    open(height),
    `<rect width="${SIZE}" height="${height}" fill="${colours.background}"/>`,
    `<rect x="${MARGIN}" y="70" width="120" height="10" fill="${colours.accent}"/>`,
    ...lines.map(
      (line, i) =>
        `<text x="${MARGIN}" y="${150 + i * 72}" font-size="${size}" font-weight="700" fill="${colours.text}">${escapeXml(line)}</text>`,
    ),
    ...(photo.hasAlpha === true
      ? [
          `<rect x="${MARGIN}" y="${panelY}" width="${width}" height="${panelH}" rx="28" fill="${colours.text}" fill-opacity="0.08"/>`,
          ...cutoutParts(photo, colours, { x: MARGIN, y: panelY, w: width, h: panelH }),
        ]
      : [
          `<clipPath id="panel"><rect x="${MARGIN}" y="${panelY}" width="${width}" height="${panelH}" rx="28"/></clipPath>`,
          `<rect x="${MARGIN}" y="${panelY}" width="${width}" height="${panelH}" rx="28" fill="${colours.text}" fill-opacity="0.08"/>`,
          `<image clip-path="url(#panel)" x="${MARGIN}" y="${panelY}" width="${width}" height="${panelH}" preserveAspectRatio="xMidYMid meet" ${imageHref(photo)}/>`,
        ]),
    `<text x="${MARGIN}" y="${height - 60}" font-size="30" font-weight="600" fill="${colours.accent}">${nameOf(input.brandName, 30, width)}</text>`,
    `</svg>`,
  ].join('\n')
}

// The photo on the left half, the words on the right.
function renderSplit(input: Words, colours: PostColours, photo: PhotoInput, height: number): string {
  const half = SIZE / 2
  const x = half + 50
  const width = SIZE - x - 50
  const hSize = 46
  const sSize = 28
  const headline = wrap(stripUnsafe(input.headline), width, hSize, true).slice(0, 6)
  const subline = wrap(stripUnsafe(input.subline ?? ''), width, sSize, false).slice(0, 4)
  const cover = coverBox(photo, half, height)
  const top = Math.round(
    height / 2 - ((headline.length - 1) * 58 + (subline.length > 0 ? 40 + subline.length * 38 : 0)) / 2,
  )
  const texts = headline.map(
    (line, i) =>
      `<text x="${x}" y="${top + i * 58}" font-size="${hSize}" font-weight="700" fill="${colours.text}">${escapeXml(line)}</text>`,
  )
  const subTop = top + (headline.length - 1) * 58 + 56
  subline.forEach((line, i) =>
    texts.push(
      `<text x="${x}" y="${subTop + i * 38}" font-size="${sSize}" fill="${colours.text}" fill-opacity="0.9">${escapeXml(line)}</text>`,
    ),
  )
  return [
    open(height),
    `<rect width="${SIZE}" height="${height}" fill="${colours.background}"/>`,
    ...(photo.hasAlpha === true
      ? cutoutParts(photo, colours, { x: 0, y: 0, w: half, h: height })
      : [
          `<clipPath id="left"><rect x="0" y="0" width="${half}" height="${height}"/></clipPath>`,
          `<image clip-path="url(#left)" ${cover.x} ${cover.y} ${cover.w} ${cover.h} preserveAspectRatio="xMidYMid slice" ${imageHref(photo)}/>`,
        ]),
    `<rect x="${x}" y="${top - 90}" width="100" height="10" fill="${colours.accent}"/>`,
    ...texts,
    `<text x="${x}" y="${height - 60}" font-size="26" font-weight="600" fill="${colours.accent}">${nameOf(input.brandName, 26, width)}</text>`,
    `</svg>`,
  ].join('\n')
}

// The photo fills the frame; only a small strip at the foot carries one line of words and the brand's name.
function renderPhotoOnly(input: Words, colours: PostColours, photo: PhotoInput, height: number): string {
  const strip = 110
  const size = 34
  const room = SIZE - 2 * MARGIN - 300
  const clean = stripUnsafe(input.headline).replace(/\s+/g, ' ').trim()
  const line = clipLine(clean, room, size, true)
  const cover = coverBox(photo, SIZE, height - strip)
  return [
    open(height),
    `<rect width="${SIZE}" height="${height}" fill="${colours.background}"/>`,
    ...(photo.hasAlpha === true
      ? cutoutParts(photo, colours, { x: 0, y: 0, w: SIZE, h: height - strip })
      : [
          `<clipPath id="above"><rect x="0" y="0" width="${SIZE}" height="${height - strip}"/></clipPath>`,
          `<image clip-path="url(#above)" ${cover.x} ${cover.y} ${cover.w} ${cover.h} preserveAspectRatio="xMidYMid slice" ${imageHref(photo)}/>`,
        ]),
    `<text x="${MARGIN}" y="${height - 42}" font-size="${size}" font-weight="700" fill="${colours.text}">${escapeXml(line)}</text>`,
    `<text x="${SIZE - MARGIN}" y="${height - 42}" font-size="24" font-weight="600" text-anchor="end" fill="${colours.accent}">${nameOf(input.brandName, 24, 300)}</text>`,
    `</svg>`,
  ].join('\n')
}
