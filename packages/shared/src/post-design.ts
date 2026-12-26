import { createHash } from 'node:crypto'
import {
  clipLine,
  contrastRatio,
  escapeXml,
  hasGlyph,
  luminance,
  stripUnsafe,
  textWidth,
  wrap,
  type PostColours,
} from './post-visual.ts'

// The designed picture of a post made from an idea (the picture maker): a poster built by code from the headline, a
// supporting line, the brand's colours and the fixed call to action. Several layouts, chosen from the headline alone
// so the same post always draws the same and different posts differ. Everything is drawn as shapes and paths: no
// font, image or link is fetched and every text is escaped. The words use the two fonts the platform draws with.

export const DESIGN_TEMPLATES = ['split', 'diagonal', 'badge', 'motif', 'frame', 'glow'] as const
export type DesignTemplate = (typeof DESIGN_TEMPLATES)[number]

export const DESIGN_ICONS = [
  'shield',
  'clock',
  'tag',
  'star',
  'heart',
  'leaf',
  'bolt',
  'truck',
  'sparkle',
] as const
export type DesignIcon = (typeof DESIGN_ICONS)[number]

const W = 1080
const M = 80

// ---- Colour ----

const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]
const hex2 = (n: number) => clamp(n).toString(16).padStart(2, '0')
// `a` moved `t` (0 to 1) of the way to `b`.
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)]
  return '#' + [0, 1, 2].map((i) => hex2((x[i] ?? 0) * (1 - t) + (y[i] ?? 0) * t)).join('')
}

const WHITE = '#ffffff'
const INK = '#111827'

// The text colour that reads on every one of `backgrounds` (WCAG 4.5 or better): the first of the preferred colours
// that does, else white or near-black, whichever reads better on the worst of them.
export function readableOn(backgrounds: readonly string[], preferred: readonly string[] = []): string {
  const worst = (c: string) => Math.min(...backgrounds.map((b) => contrastRatio(c, b)))
  for (const c of preferred) if (worst(c) >= 4.5) return c
  return worst(WHITE) >= worst('#000000') ? WHITE : '#000000'
}

// `colour` moved towards white or black (whichever stands out more from `background`) until it reaches `minimum`.
export function ensureContrast(colour: string, background: string, minimum: number): string {
  if (contrastRatio(colour, background) >= minimum) return colour
  const target = contrastRatio(WHITE, background) >= contrastRatio('#000000', background) ? WHITE : '#000000'
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    const c = mix(colour, target, t)
    if (contrastRatio(c, background) >= minimum) return c
  }
  return target
}

export interface DesignPalette {
  primary: string
  deep: string
  tint: string
  pale: string
  accent: string
  // Text on the primary colour, on the deep colour, on the pale colour and on the accent.
  onPrimary: string
  onDeep: string
  onPale: string
  onAccent: string
}

export function paletteOf(colours: PostColours): DesignPalette {
  // A very light brand background cannot carry a poster of its own: the accent, or a dark blue, takes its place.
  const primary =
    luminance(colours.background) < 0.45
      ? colours.background
      : luminance(colours.accent) < 0.45
        ? colours.accent
        : '#14213d'
  const deep = mix(primary, '#000000', 0.45)
  const pale = mix(primary, WHITE, 0.92)
  let accent = colours.accent
  // An accent the same as the primary colour would vanish: use a warm fallback or a tint of it instead.
  if (contrastRatio(accent, primary) < 1.6)
    accent = contrastRatio('#fca311', primary) >= 3 ? '#fca311' : '#ffd166'
  return {
    primary,
    deep,
    tint: mix(primary, WHITE, 0.75),
    pale,
    accent,
    onPrimary: readableOn([primary]),
    onDeep: readableOn([deep]),
    onPale: ensureContrast(deep, pale, 7),
    onAccent: readableOn([accent], [INK, WHITE]),
  }
}

// ---- Choosing ----

const hashOf = (text: string): number =>
  createHash('sha256').update(text.trim().toLowerCase().replace(/\s+/g, ' ')).digest().readUInt32BE(0)

export const designTemplateOf = (headline: string): DesignTemplate =>
  DESIGN_TEMPLATES[hashOf(headline) % DESIGN_TEMPLATES.length] ?? 'split'

const ICON_WORDS: readonly (readonly [DesignIcon, RegExp])[] = [
  ['tag', /offer|sale|discount|deal|\boff\b|save|saving|price|cheap|afford|%|ऑफर|छूट|सस्त/i],
  [
    'shield',
    /warrant|guarantee|trust|safe|secur|protect|insur|certif|genuine|authentic|वारंटी|गारंटी|सुरक्ष/i,
  ],
  ['clock', /hour|\bopen\b|\btime\b|24\/7|schedule|book|appointment|minute|today|tomorrow|घंटे|समय/i],
  ['bolt', /speed|fast|quick|instant|power|energy|boost|rapid|turbo|तेज/i],
  ['truck', /deliver|shipping|dispatch|courier|doorstep|डिलीवरी/i],
  ['leaf', /natural|organic|green|fresh|\beco\b|plant|herbal|pure|garden|जैविक|प्राकृतिक/i],
  ['heart', /care|love|health|family|gentle|kind|thank|wellness|प्यार|देखभाल/i],
  ['star', /quality|best|premium|top|rated|review|excellen|finest|luxur|award|गुणवत्ता/i],
]

// The line icon for a post: from its headline first, then its supporting words; a sparkle when nothing fits.
export function iconFor(headline: string, more = ''): DesignIcon {
  for (const text of [headline, `${headline} ${more}`])
    for (const [icon, words] of ICON_WORDS) if (words.test(text)) return icon
  return 'sparkle'
}

// Icons are drawn on a 24 by 24 grid with a round stroke.
const ICON_PATHS: Record<DesignIcon, string> = {
  shield:
    '<path d="M12 3l7.5 3v5.5c0 4.8-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.7-7.5-9.5V6z"/><path d="M8.5 12l2.6 2.6 4.6-5.2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.3l3.6 2.2"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.6" cy="7.6" r="1.3"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  heart:
    '<path d="M12 20.5S3.5 15.2 3.5 9A4.5 4.5 0 0 1 12 7.1 4.5 4.5 0 0 1 20.5 9c0 6.2-8.5 11.5-8.5 11.5z"/>',
  leaf: '<path d="M20 4C10 4 5 9 5 16c0 1 .1 2 .3 3 .7.3 1.7.5 2.7.5C15 19.5 20 14 20 4z"/><path d="M5 19c3-5.5 6-8.5 11-11"/>',
  bolt: '<path d="M13 2.5L4.5 13.5H11L10 21.5 19.5 10H13z"/>',
  truck:
    '<path d="M3 6.5h11v10H3z"/><path d="M14 10h4l3 3.2v3.3h-7z"/><circle cx="7.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/>',
  sparkle:
    '<path d="M11 3l1.9 5.6L18.5 10.5 12.9 12.4 11 18l-1.9-5.6L3.5 10.5l5.6-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
}

// ---- Words ----

const supported = (text: string): string =>
  [...stripUnsafe(text)]
    .filter((ch) => /\s/.test(ch) || /[\u0900-\u097F\u200C\u200D]/.test(ch) || hasGlyph(ch))
    .join('')
const tidy = (text: string): string => supported(text).replace(/\s+/g, ' ').trim()
const hasDevanagari = (text: string) => /[ऀ-ॿ]/.test(text)
const lineHeightOf = (text: string, size: number, ratio: number) =>
  Math.round(size * (hasDevanagari(text) ? ratio + 0.2 : ratio))

// The supporting line of a post: the first sentence of its caption, without hashtags and links, cut safely.
export function supportingLine(caption: string | null | undefined, max = 140): string {
  const plain = tidy((caption ?? '').replace(/https?:\/\/\S+/g, ' ').replace(/[#@][\p{L}\p{N}_]+/gu, ' '))
  if (plain === '') return ''
  const first = plain.split(/(?<=[.!?।])\s+/)[0] ?? plain
  if ([...first].length <= max) return first.replace(/[.]+$/, '')
  const cut = [...first].slice(0, max).join('')
  const atSpace = cut.lastIndexOf(' ')
  return (atSpace > max * 0.5 ? cut.slice(0, atSpace) : cut).replace(/[\s,;:.-]+$/, '') + '…'
}

interface Fitted {
  lines: string[]
  size: number
  lh: number
  height: number
}

// The words at the largest size (from `max` down to `min`) that fit the box without cutting a word; at the smallest
// size what still does not fit is cut with an ellipsis. Never more than `maxLines` lines.
export function fitWords(
  text: string,
  o: {
    width: number
    height: number
    max: number
    min: number
    bold: boolean
    maxLines: number
    ratio?: number
  },
): Fitted {
  const clean = tidy(text)
  const words = clean.split(' ').filter((w) => w !== '')
  const ratio = o.ratio ?? 1.16
  const tryAt = (size: number): Fitted | null => {
    const lh = lineHeightOf(clean, size, ratio)
    const lines = wrap(clean, o.width, size, o.bold)
    const cutWord = words.some((w) => textWidth(w, size, o.bold) > o.width)
    if (cutWord || lines.length > o.maxLines || lines.length * lh > o.height) return null
    return { lines, size, lh, height: lines.length * lh }
  }
  for (let size = o.max; size >= o.min; size -= 2) {
    const fitted = tryAt(size)
    if (fitted !== null) return fitted
  }
  const size = o.min
  const lh = lineHeightOf(clean, size, ratio)
  const room = Math.max(1, Math.min(o.maxLines, Math.floor(o.height / lh)))
  const all = wrap(clean, o.width, size, o.bold)
  const lines = all.slice(0, room)
  if (all.length > room) lines[room - 1] = clipLine((lines[room - 1] ?? '') + ' …', o.width, size, o.bold)
  const kept = lines.map((l) => clipLine(l, o.width, size, o.bold))
  return { lines: kept, size, lh, height: kept.length * lh }
}

// ---- Drawing parts ----

const n = (v: number) => String(Math.round(v * 10) / 10)

interface Pair {
  what: string
  fg: string
  bg: string
}

interface Ctx {
  H: number
  p: DesignPalette
  id: string
  headline: string
  sub: string
  brand: string
  cta: string
  icon: DesignIcon
  seed: number
  out: string[]
  pairs: Pair[]
}

const text = (
  x: number,
  y: number,
  size: number,
  value: string,
  o: {
    fill: string
    bold?: boolean
    anchor?: 'start' | 'middle' | 'end'
    opacity?: number
    spacing?: number
  },
) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}"${o.bold === true ? ' font-weight="700"' : ''}${
    o.anchor && o.anchor !== 'start' ? ` text-anchor="${o.anchor}"` : ''
  }${o.spacing ? ` letter-spacing="${o.spacing}"` : ''} fill="${o.fill}"${
    o.opacity !== undefined ? ` fill-opacity="${o.opacity}"` : ''
  }>${escapeXml(value)}</text>`

// Puts lines of words from `top` (the top of the first line), left, centred or right of `x`.
function put(
  ctx: Ctx,
  f: Fitted,
  x: number,
  top: number,
  o: { fill: string; bg: string; bold: boolean; anchor?: 'start' | 'middle' | 'end'; what: string },
): void {
  f.lines.forEach((line, i) =>
    ctx.out.push(
      text(x, top + f.size * 0.82 + i * f.lh, f.size, line, {
        fill: o.fill,
        bold: o.bold,
        ...(o.anchor === undefined ? {} : { anchor: o.anchor }),
      }),
    ),
  )
  ctx.pairs.push({ what: o.what, fg: o.fill, bg: o.bg })
}

const iconAt = (
  name: DesignIcon,
  cx: number,
  cy: number,
  size: number,
  stroke: string,
  width = 1.7,
  extra = '',
) =>
  `<g transform="translate(${n(cx - size / 2)} ${n(cy - size / 2)}) scale(${n(size / 24)})" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${extra}>${ICON_PATHS[name]}</g>`

// A round badge holding the topic icon, with a soft offset shadow.
function badge(ctx: Ctx, cx: number, cy: number, r: number, fill: string, stroke: string): void {
  ctx.out.push(
    `<circle cx="${n(cx)}" cy="${n(cy + r * 0.14)}" r="${n(r)}" fill="#000000" fill-opacity="0.2"/>`,
    `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${fill}"/>`,
    iconAt(ctx.icon, cx, cy, r * 1.05, stroke, 1.8),
  )
  ctx.pairs.push({ what: 'icon', fg: stroke, bg: fill })
}

const CTA_SIZE = 32
const CTA_H = 76
const ctaWidth = (ctx: Ctx) => Math.round(textWidth(ctx.cta, CTA_SIZE, true)) + 36 + 24 + 20 + 34

// The call to action: a pill with an arrow. Returns its width.
function ctaPill(ctx: Ctx, x: number, y: number, fill: string, ink: string): number {
  const w = ctaWidth(ctx)
  const ay = y + CTA_H / 2
  ctx.out.push(
    `<rect x="${n(x)}" y="${n(y + 8)}" width="${w}" height="${CTA_H}" rx="${CTA_H / 2}" fill="#000000" fill-opacity="0.22"/>`,
    `<rect x="${n(x)}" y="${n(y)}" width="${w}" height="${CTA_H}" rx="${CTA_H / 2}" fill="${fill}"/>`,
    text(x + 36, ay + CTA_SIZE * 0.35, CTA_SIZE, ctx.cta, { fill: ink, bold: true }),
    `<path d="M${n(x + w - 34 - 22)} ${n(ay)}h22m-8 -8l8 8l-8 8" fill="none" stroke="${ink}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
  )
  ctx.pairs.push({ what: 'call to action', fg: ink, bg: fill })
  return w
}

const CHIP_H = 56
const CHIP_TEXT = 28
function chipWidth(ctx: Ctx, room: number): { name: string; width: number } {
  const name = clipLine(tidy(ctx.brand).slice(0, 60), Math.max(80, room - CHIP_H - 24), CHIP_TEXT, true)
  return { name, width: CHIP_H + Math.round(textWidth(name, CHIP_TEXT, true)) + 28 }
}

// The business's name in a chip with its first letter in a round mark. `fill` must be opaque (text is checked on it).
function chip(ctx: Ctx, x: number, y: number, room: number, fill: string, ink: string, mark: string): number {
  const { name, width } = chipWidth(ctx, room)
  const initial = [...tidy(ctx.brand)][0]?.toUpperCase() ?? ''
  const markInk = readableOn([mark])
  ctx.out.push(
    `<rect x="${n(x)}" y="${n(y)}" width="${width}" height="${CHIP_H}" rx="${CHIP_H / 2}" fill="${fill}"/>`,
    `<circle cx="${n(x + CHIP_H / 2)}" cy="${n(y + CHIP_H / 2)}" r="${CHIP_H / 2 - 8}" fill="${mark}"/>`,
  )
  if (initial !== '')
    ctx.out.push(
      text(x + CHIP_H / 2, y + CHIP_H / 2 + 8, 22, initial, { fill: markInk, bold: true, anchor: 'middle' }),
    )
  ctx.out.push(text(x + CHIP_H + 4, y + CHIP_H / 2 + 9, CHIP_TEXT, name, { fill: ink, bold: true }))
  ctx.pairs.push({ what: 'name', fg: ink, bg: fill }, { what: 'name mark', fg: markInk, bg: mark })
  return width
}

const dots = (id: string, colour: string, opacity: number, gap = 38, r = 3.4) =>
  `<pattern id="${id}" width="${gap}" height="${gap}" patternUnits="userSpaceOnUse"><circle cx="${gap / 2}" cy="${gap / 2}" r="${r}" fill="${colour}" fill-opacity="${opacity}"/></pattern>`

const stripes = (id: string, colour: string, opacity: number, gap = 34) =>
  `<pattern id="${id}" width="${gap}" height="${gap}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="${gap}" fill="${colour}" fill-opacity="${opacity}"/></pattern>`

const linear = (id: string, a: string, b: string, x2 = 0, y2 = 1) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`

// ---- The layouts ----

// 1. Big type on a colour panel with a slanted foot; the supporting line, the call to action and the name below.
function split(c: Ctx): void {
  const { H, p } = c
  const edge = Math.round(H * 0.6)
  const drop = 60
  const floor = edge - drop - 36
  c.out.push(
    `<defs>${linear(c.id + 'p', p.primary, p.deep, 0.35, 1)}${dots(c.id + 'd', p.onPrimary, 0.22)}<clipPath id="${c.id}c"><polygon points="0,0 ${W},0 ${W},${edge - drop} 0,${edge + 40}"/></clipPath></defs>`,
    `<rect width="${W}" height="${H}" fill="${p.pale}"/>`,
    `<polygon points="0,0 ${W},0 ${W},${edge - drop} 0,${edge + 40}" fill="url(#${c.id}p)"/>`,
    `<g clip-path="url(#${c.id}c)"><circle cx="${W - 70}" cy="${edge - 150}" r="250" fill="${p.accent}" fill-opacity="0.14"/><rect x="${W - 330}" y="40" width="280" height="190" fill="url(#${c.id}d)"/></g>`,
    `<polygon points="0,${edge + 40} ${W},${edge - drop} ${W},${edge - drop + 14} 0,${edge + 54}" fill="${p.accent}"/>`,
  )
  badge(c, M + 46, 112, 46, p.accent, p.onAccent)
  const top = 200
  const f = fitWords(c.headline, {
    width: W - 2 * M,
    height: floor - top,
    max: 150,
    min: 46,
    bold: true,
    maxLines: 6,
    ratio: 1.12,
  })
  put(c, f, M, top + Math.max(0, (floor - top - f.height) * 0.3), {
    fill: p.onPrimary,
    bg: p.primary,
    bold: true,
    what: 'headline',
  })
  const rowY = H - M - CTA_H
  const subTop = edge + 110
  if (c.sub !== '') {
    const s = fitWords(c.sub, {
      width: W - 2 * M,
      height: rowY - 30 - subTop,
      max: 42,
      min: 28,
      bold: false,
      maxLines: 2,
      ratio: 1.3,
    })
    put(c, s, M, subTop, { fill: p.onPale, bg: p.pale, bold: false, what: 'supporting line' })
  }
  const w = ctaPill(c, M, rowY, p.primary, p.onPrimary)
  const room = W - 2 * M - w - 28
  const cw = chipWidth(c, room).width
  chip(c, W - M - cw, rowY + (CTA_H - CHIP_H) / 2, room, p.tint, p.deep, p.primary)
}

// 2. A bold accent band cuts across the foot of a gradient poster.
function diagonal(c: Ctx): void {
  const { H, p } = c
  const left = Math.round(H * 0.72)
  const right = Math.round(H * 0.54)
  c.out.push(
    `<defs>${linear(c.id + 'p', p.primary, p.deep)}${stripes(c.id + 's', p.onPrimary, 0.08)}</defs>`,
    `<rect width="${W}" height="${H}" fill="url(#${c.id}p)"/>`,
    `<rect x="${W - 420}" y="0" width="420" height="${Math.round(H * 0.42)}" fill="url(#${c.id}s)"/>`,
    `<circle cx="${W - 120}" cy="150" r="190" fill="${p.accent}" fill-opacity="0.13"/>`,
    `<polygon points="0,${left - 56} ${W},${right - 56} ${W},${right - 36} 0,${left - 36}" fill="${p.accent}" fill-opacity="0.45"/>`,
    `<polygon points="0,${left} ${W},${right} ${W},${H} 0,${H}" fill="${p.accent}"/>`,
  )
  badge(c, M + 46, 128, 46, p.accent, p.onAccent)
  const top = 220
  const floor = right - 80
  const f = fitWords(c.headline, {
    width: W - 2 * M,
    height: floor - top,
    max: 150,
    min: 46,
    bold: true,
    maxLines: 6,
    ratio: 1.12,
  })
  put(c, f, M, top + Math.max(0, (floor - top - f.height) * 0.3), {
    fill: p.onPrimary,
    bg: p.primary,
    bold: true,
    what: 'headline',
  })
  const rowY = H - M - CTA_H
  if (c.sub !== '') {
    const subTop = left + 24
    const s = fitWords(c.sub, {
      width: W - 2 * M,
      height: rowY - 28 - subTop,
      max: 40,
      min: 28,
      bold: false,
      maxLines: 2,
      ratio: 1.3,
    })
    put(c, s, M, subTop, { fill: p.onAccent, bg: p.accent, bold: false, what: 'supporting line' })
  }
  const w = ctaPill(c, M, rowY, p.deep, p.onDeep)
  const room = W - 2 * M - w - 28
  const cw = chipWidth(c, room).width
  chip(c, W - M - cw, rowY + (CTA_H - CHIP_H) / 2, room, p.deep, p.onDeep, p.accent)
}

// 3. A pattern backdrop with one raised card: the icon above it, the call to action across its foot.
function badgeCard(c: Ctx): void {
  const { H, p } = c
  const cardTop = Math.round(H * 0.17)
  const cardBottom = H - 270
  const cardX = M
  const cardW = W - 2 * M
  const mid = W / 2
  c.out.push(
    `<defs>${linear(c.id + 'p', p.deep, mix(p.deep, '#000000', 0.35))}${dots(c.id + 'd', p.onDeep, 0.2, 40, 3.6)}</defs>`,
    `<rect width="${W}" height="${H}" fill="url(#${c.id}p)"/>`,
    `<rect width="${W}" height="${H}" fill="url(#${c.id}d)"/>`,
    `<circle cx="40" cy="${H - 120}" r="230" fill="${p.accent}" fill-opacity="0.2"/>`,
    `<circle cx="${W - 20}" cy="150" r="180" fill="${p.primary}" fill-opacity="0.5"/>`,
    `<rect x="${cardX + 14}" y="${cardTop + 22}" width="${cardW}" height="${cardBottom - cardTop}" rx="44" fill="#000000" fill-opacity="0.3"/>`,
    `<rect x="${cardX}" y="${cardTop}" width="${cardW}" height="${cardBottom - cardTop}" rx="44" fill="${p.pale}"/>`,
    `<rect x="${cardX + 40}" y="${cardBottom - 22}" width="${cardW - 80}" height="8" rx="4" fill="${p.accent}"/>`,
  )
  badge(c, mid, cardTop, 66, p.accent, p.onAccent)
  const inner = cardW - 120
  const top = cardTop + 120
  const bottom = cardBottom - 76
  const hasSub = c.sub !== ''
  const f = fitWords(c.headline, {
    width: inner,
    height: bottom - top - (hasSub ? 140 : 0),
    max: 120,
    min: 44,
    bold: true,
    maxLines: 6,
    ratio: 1.12,
  })
  const s = hasSub
    ? fitWords(c.sub, { width: inner, height: 110, max: 40, min: 28, bold: false, maxLines: 2, ratio: 1.3 })
    : null
  const block = f.height + (s ? 34 + s.height : 0)
  const start = top + Math.max(0, (bottom - top - block) / 2)
  put(c, f, mid, start, { fill: p.onPale, bg: p.pale, bold: true, anchor: 'middle', what: 'headline' })
  if (s)
    put(c, s, mid, start + f.height + 34, {
      fill: ensureContrast(mix(p.deep, p.pale, 0.2), p.pale, 7),
      bg: p.pale,
      bold: false,
      anchor: 'middle',
      what: 'supporting line',
    })
  const w = ctaWidth(c)
  ctaPill(c, mid - w / 2, cardBottom - CTA_H / 2 - 10, p.primary, p.onPrimary)
  const room = W - 2 * M
  const cw = chipWidth(c, room).width
  chip(c, mid - cw / 2, cardBottom + CTA_H / 2 + 50, room, mix(p.deep, WHITE, 0.14), p.onDeep, p.accent)
}

// 4. Left-aligned type beside a very large faint motif: a number from the headline, or the topic icon.
function motif(c: Ctx): void {
  const { H, p } = c
  const number = /\d{1,3}\s?%?/.exec(c.headline)?.[0].replace(/\s/g, '')
  const x = M + 34
  c.out.push(
    `<defs>${linear(c.id + 'p', p.pale, p.tint, 0, 1)}${dots(c.id + 'd', p.primary, 0.22, 34, 3)}</defs>`,
    `<rect width="${W}" height="${H}" fill="url(#${c.id}p)"/>`,
    `<rect x="${W - 360}" y="${H - 520}" width="300" height="220" fill="url(#${c.id}d)"/>`,
  )
  if (number !== undefined) {
    let size = 420
    while (textWidth(number, size, true) > W - 120 && size > 120) size -= 10
    c.out.push(
      text(W - 40, Math.round(H * 0.6), size, number, {
        fill: p.primary,
        bold: true,
        anchor: 'end',
        opacity: 0.09,
      }),
    )
  } else {
    c.out.push(iconAt(c.icon, W - 330, Math.round(H * 0.5), 560, p.primary, 1.1, ' stroke-opacity="0.13"'))
  }
  c.out.push(`<rect x="${M}" y="${M + 6}" width="120" height="12" rx="6" fill="${p.accent}"/>`)
  const top = M + 60
  const rowY = H - M - CTA_H
  const subH = c.sub !== '' ? 130 : 0
  const floor = rowY - 40 - subH
  const f = fitWords(c.headline, {
    width: W - M - x,
    height: floor - top,
    max: 150,
    min: 46,
    bold: true,
    maxLines: 7,
    ratio: 1.1,
  })
  c.out.push(
    `<rect x="${M}" y="${n(top + 8)}" width="14" height="${f.height - 20}" rx="7" fill="${p.accent}"/>`,
  )
  put(c, f, x, top, { fill: p.onPale, bg: p.pale, bold: true, what: 'headline' })
  if (c.sub !== '') {
    const s = fitWords(c.sub, {
      width: W - M - x,
      height: 110,
      max: 40,
      min: 28,
      bold: false,
      maxLines: 2,
      ratio: 1.3,
    })
    put(c, s, x, top + f.height + 30, {
      fill: ensureContrast(mix(p.deep, p.pale, 0.2), p.pale, 7),
      bg: mix(p.pale, p.tint, 0.5),
      bold: false,
      what: 'supporting line',
    })
  }
  const w = ctaPill(c, M, rowY, p.primary, p.onPrimary)
  const room = W - 2 * M - w - 28
  const cw = chipWidth(c, room).width
  chip(c, W - M - cw, rowY + (CTA_H - CHIP_H) / 2, room, p.pale, p.onPale, p.primary)
}

// 5. A framed card with corner marks, everything centred.
function frame(c: Ctx): void {
  const { H, p } = c
  const inset = 40
  const mid = W / 2
  const corner = (x: number, y: number, dx: number, dy: number) =>
    `<path d="M${x} ${y + dy * 90}V${y}H${x + dx * 90}" fill="none" stroke="${p.accent}" stroke-width="12" stroke-linecap="square"/>`
  c.out.push(
    `<defs>${linear(c.id + 'p', p.pale, p.tint, 0.4, 1)}</defs>`,
    `<rect width="${W}" height="${H}" fill="url(#${c.id}p)"/>`,
    `<rect x="${inset}" y="${inset}" width="${W - 2 * inset}" height="${H - 2 * inset}" fill="none" stroke="${p.deep}" stroke-width="4"/>`,
    `<rect x="${inset + 22}" y="${inset + 22}" width="${W - 2 * inset - 44}" height="${H - 2 * inset - 44}" fill="none" stroke="${p.primary}" stroke-opacity="0.35" stroke-width="2"/>`,
    corner(inset, inset, 1, 1),
    corner(W - inset, inset, -1, 1),
    corner(inset, H - inset, 1, -1),
    corner(W - inset, H - inset, -1, -1),
  )
  const chipY = H - inset - 36 - CHIP_H
  const ctaY = chipY - 28 - CTA_H
  const top = inset + 70
  const bottom = ctaY - 40
  const inner = W - 2 * M - 40
  const hasSub = c.sub !== ''
  const iconBlock = 104 + 38
  const divider = 56
  const f = fitWords(c.headline, {
    width: inner,
    height: bottom - top - iconBlock - (hasSub ? divider + 110 : 0),
    max: 120,
    min: 44,
    bold: true,
    maxLines: 6,
    ratio: 1.12,
  })
  const s = hasSub
    ? fitWords(c.sub, {
        width: inner - 60,
        height: 110,
        max: 40,
        min: 28,
        bold: false,
        maxLines: 2,
        ratio: 1.3,
      })
    : null
  const block = iconBlock + f.height + (s ? divider + s.height : 0)
  const start = top + Math.max(0, (bottom - top - block) / 2)
  badge(c, mid, start + 52, 52, p.primary, p.onPrimary)
  put(c, f, mid, start + iconBlock, {
    fill: p.onPale,
    bg: p.pale,
    bold: true,
    anchor: 'middle',
    what: 'headline',
  })
  if (s) {
    const dy = start + iconBlock + f.height + divider / 2
    c.out.push(
      `<path d="M${mid - 110} ${n(dy)}H${mid - 22}M${mid + 22} ${n(dy)}H${mid + 110}" stroke="${p.accent}" stroke-width="5" stroke-linecap="round"/>`,
      `<path d="M${mid} ${n(dy - 11)}l11 11l-11 11l-11 -11z" fill="${p.accent}"/>`,
    )
    put(c, s, mid, start + iconBlock + f.height + divider, {
      fill: ensureContrast(mix(p.deep, p.pale, 0.2), p.pale, 7),
      bg: p.pale,
      bold: false,
      anchor: 'middle',
      what: 'supporting line',
    })
  }
  const w = ctaWidth(c)
  ctaPill(c, mid - w / 2, ctaY, p.primary, p.onPrimary)
  const cw = chipWidth(c, W - 2 * M - 40).width
  chip(c, mid - cw / 2, chipY, W - 2 * M - 40, p.tint, p.deep, p.primary)
}

// 6. A rich gradient with soft shapes; the supporting line sits on a glass strip.
function glow(c: Ctx): void {
  const { H, p } = c
  // The gradient only ever moves away from the text colour's opposite, so the words keep their contrast along it.
  const ink = p.onPrimary
  const dark = ink === WHITE
  const far0 = dark ? p.deep : mix(p.primary, WHITE, 0.25)
  const far = contrastRatio(ink, far0) >= 4.5 ? far0 : p.primary
  const glass = dark ? '#000000' : WHITE
  const chipFill = dark ? mix(p.primary, '#000000', 0.3) : mix(p.primary, WHITE, 0.5)
  c.out.push(
    `<defs>${linear(c.id + 'p', p.primary, far, 1, 1)}<radialGradient id="${c.id}r" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${p.accent}" stop-opacity="0.5"/><stop offset="1" stop-color="${p.accent}" stop-opacity="0"/></radialGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="url(#${c.id}p)"/>`,
    `<circle cx="${W - 90}" cy="${Math.round(H * 0.3)}" r="420" fill="url(#${c.id}r)"/>`,
    `<circle cx="${W - 70}" cy="${H - 100}" r="190" fill="none" stroke="${p.onPrimary}" stroke-opacity="0.16" stroke-width="3"/>`,
    `<circle cx="${W - 70}" cy="${H - 100}" r="130" fill="none" stroke="${p.onPrimary}" stroke-opacity="0.12" stroke-width="3"/>`,
    `<circle cx="-30" cy="${Math.round(H * 0.55)}" r="200" fill="${p.onPrimary}" fill-opacity="0.06"/>`,
  )
  badge(c, M + 46, 128, 46, p.accent, p.onAccent)
  const rowY = H - M - CTA_H
  const subBox = c.sub !== '' ? 170 : 0
  const top = 230
  const floor = rowY - 36 - subBox
  const f = fitWords(c.headline, {
    width: W - 2 * M,
    height: floor - top,
    max: 150,
    min: 46,
    bold: true,
    maxLines: 6,
    ratio: 1.12,
  })
  const hTop = top + Math.max(0, (floor - top - f.height) * 0.4)
  put(c, f, M, hTop, { fill: ink, bg: p.primary, bold: true, what: 'headline' })
  if (c.sub !== '') {
    const s = fitWords(c.sub, {
      width: W - 2 * M - 70,
      height: 100,
      max: 38,
      min: 28,
      bold: false,
      maxLines: 2,
      ratio: 1.3,
    })
    const boxY = Math.min(rowY - 36 - (s.height + 56), hTop + f.height + 40)
    c.out.push(
      `<rect x="${M}" y="${n(boxY)}" width="${W - 2 * M}" height="${s.height + 56}" rx="26" fill="${glass}" fill-opacity="0.22"/>`,
      `<rect x="${M}" y="${n(boxY + 20)}" width="10" height="${s.height + 16}" rx="5" fill="${p.accent}"/>`,
    )
    put(c, s, M + 44, boxY + 28, { fill: ink, bg: p.primary, bold: false, what: 'supporting line' })
  }
  const w = ctaPill(c, M, rowY, p.accent, p.onAccent)
  const room = W - 2 * M - w - 28
  const cw = chipWidth(c, room).width
  chip(c, W - M - cw, rowY + (CTA_H - CHIP_H) / 2, room, chipFill, readableOn([chipFill]), p.accent)
}

const LAYOUTS: Record<DesignTemplate, (c: Ctx) => void> = {
  split,
  diagonal,
  badge: badgeCard,
  motif,
  frame,
  glow,
}

export interface DesignInput {
  headline: string
  // The supporting line, or the caption it is taken from.
  subline?: string | null
  caption?: string | null
  brandName: string
  colours: PostColours
  aspect?: 'square' | 'portrait'
  // The fixed call to action, always drawn.
  cta: string
  // For tests and the contact sheet: draw this layout instead of the one the headline chooses.
  template?: DesignTemplate
}

export interface Designed {
  svg: string
  template: DesignTemplate
  icon: DesignIcon
  // Every text and the colour behind it, for the contrast check.
  pairs: readonly Pair[]
  width: number
  height: number
}

export function designPicture(input: DesignInput): Designed {
  const H = input.aspect === 'portrait' ? 1350 : 1080
  const headline = tidy(input.headline).slice(0, 200) || tidy(input.brandName)
  const sub = tidy(input.subline ?? '') !== '' ? supportingLine(input.subline) : supportingLine(input.caption)
  const seed = hashOf(input.headline)
  const template = input.template ?? designTemplateOf(input.headline)
  const ctx: Ctx = {
    H,
    p: paletteOf(input.colours),
    id: 'd' + seed.toString(36),
    headline,
    sub,
    brand: input.brandName,
    cta: tidy(input.cta),
    icon: iconFor(headline, sub),
    seed,
    out: [],
    pairs: [],
  }
  LAYOUTS[template](ctx)
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">`,
    ...ctx.out,
    `</svg>`,
  ].join('\n')
  return { svg, template, icon: ctx.icon, pairs: ctx.pairs, width: W, height: H }
}

export const renderDesignedSvg = (input: DesignInput): string => designPicture(input).svg
