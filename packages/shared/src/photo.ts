// The brand's photo library: pure rules, no I/O. The type of a file is what its bytes say (never what it was
// called or declared); metadata is cut out without touching the picture; addresses are judged by text; and the
// photo of a post is chosen by the product it shows.

export const PHOTO_MAX_BYTES = 1_572_864
export const PHOTO_MAX_LIVE = 40
export const PHOTO_MAX_CANDIDATES = 12
export const PHOTO_MIN_SIDE = 200
export const PHOTO_MAX_SIDE = 8000
export type PhotoMime = 'image/jpeg' | 'image/png' | 'image/webp'

const u16be = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!
const u32be = (b: Uint8Array, at: number): number =>
  b[at]! * 0x1000000 + ((b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!)
const u16le = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8)
const u24le = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)
const u32le = (b: Uint8Array, at: number): number => u24le(b, at) + b[at + 3]! * 0x1000000
const ascii = (b: Uint8Array, at: number, n: number): string =>
  Buffer.from(b.subarray(at, at + n)).toString('latin1')

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex')

function kindOf(bytes: Uint8Array): PhotoMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && Buffer.from(bytes.subarray(0, 8)).equals(PNG_SIGNATURE)) return 'image/png'
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP')
    return 'image/webp'
  return null
}

function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  let i = 2
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null
    const m = b[i + 1]!
    if (m === 0xff) {
      i += 1
      continue
    }
    if (m === 0xd9 || m === 0xda) return null
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2
      continue
    }
    const len = u16be(b, i + 2)
    if (len < 2) return null
    const isFrame = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc
    if (isFrame) return i + 9 <= b.length ? { height: u16be(b, i + 5), width: u16be(b, i + 7) } : null
    i += 2 + len
  }
  return null
}

function webpSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 25) return null
  const type = ascii(b, 12, 4)
  if (type === 'VP8X') {
    if (b.length < 30) return null
    if ((b[20]! & 0x02) !== 0) return null // animated
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 }
  }
  if (type === 'VP8 ') {
    if (b.length < 30) return null
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff }
  }
  if (type === 'VP8L') {
    if (b[20] !== 0x2f) return null
    const bits = u32le(b, 21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  return null
}

// The type and the size of a picture, from its bytes; null when it is not a JPEG, PNG or still WebP, when its
// size cannot be read, or when it is too small or too large in pixels.
export function sniffPhoto(bytes: Uint8Array): { mime: PhotoMime; width: number; height: number } | null {
  const mime = kindOf(bytes)
  if (mime === null) return null
  let size: { width: number; height: number } | null = null
  try {
    size =
      mime === 'image/jpeg'
        ? jpegSize(bytes)
        : mime === 'image/png'
          ? bytes.length >= 24 && ascii(bytes, 12, 4) === 'IHDR'
            ? { width: u32be(bytes, 16), height: u32be(bytes, 20) }
            : null
          : webpSize(bytes)
  } catch {
    return null
  }
  if (size === null) return null
  const ok = (n: number) => n >= PHOTO_MIN_SIDE && n <= PHOTO_MAX_SIDE
  return ok(size.width) && ok(size.height) ? { mime, ...size } : null
}

// ---- Metadata: removed by copying only what draws the picture ----

const ICC = 'ICC_PROFILE\0'
function stripJpeg(b: Buffer): Buffer | null {
  const out: Buffer[] = [Buffer.from([0xff, 0xd8])]
  let i = 2
  for (;;) {
    if (i + 1 >= b.length || b[i] !== 0xff) return null
    const m = b[i + 1]!
    if (m === 0xff) {
      i += 1
      continue
    }
    if (m === 0xd9) {
      out.push(Buffer.from([0xff, 0xd9]))
      return Buffer.concat(out)
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      out.push(b.subarray(i, i + 2))
      i += 2
      continue
    }
    if (i + 3 >= b.length) return null
    const len = u16be(b, i + 2)
    if (len < 2 || i + 2 + len > b.length) return null
    const data = b.subarray(i + 4, i + 2 + len)
    const keep =
      m === 0xe2
        ? data.subarray(0, ICC.length).toString('latin1') === ICC
        : m === 0xee
          ? data.subarray(0, 5).toString('latin1') === 'Adobe'
          : m === 0xfe || (m >= 0xe1 && m <= 0xef)
            ? false
            : true
    if (keep) out.push(b.subarray(i, i + 2 + len))
    i += 2 + len
    if (m === 0xda) {
      let j = i
      for (;;) {
        if (j + 1 >= b.length) return null
        if (b[j] === 0xff) {
          const n = b[j + 1]!
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) {
            j += 2
            continue
          }
          break
        }
        j += 1
      }
      out.push(b.subarray(i, j))
      i = j
    }
  }
}

const PNG_KEEP = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'bKGD',
  'pHYs',
])
function stripPng(b: Buffer): Buffer | null {
  if (!b.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  const out: Buffer[] = [b.subarray(0, 8)]
  let i = 8
  let first = true
  while (i + 12 <= b.length) {
    const len = u32be(b, i)
    const end = i + 12 + len
    if (end > b.length) return null
    const type = ascii(b, i + 4, 4)
    if (first && type !== 'IHDR') return null
    first = false
    if (PNG_KEEP.has(type)) out.push(b.subarray(i, end))
    i = end
    if (type === 'IEND') return Buffer.concat(out)
  }
  return null
}

function stripWebp(b: Buffer): Buffer | null {
  if (b.length < 20) return null
  const total = u32le(b, 4) + 8
  if (total > b.length || total < 20) return null
  const chunks: Buffer[] = []
  let i = 12
  while (i + 8 <= total) {
    const type = ascii(b, i, 4)
    const len = u32le(b, i + 4)
    const end = i + 8 + len + (len % 2)
    if (end > total) return null
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = Buffer.from(b.subarray(i, end))
      if (type === 'VP8X') {
        if ((chunk[8]! & 0x02) !== 0) return null
        chunk[8] = chunk[8]! & ~0x0c
      }
      chunks.push(chunk)
    }
    i = end
  }
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks])
  const head = Buffer.alloc(8)
  head.write('RIFF', 0, 'latin1')
  head.writeUInt32LE(body.length, 4)
  return Buffer.concat([head, body])
}

// The same picture without its EXIF (the place and the camera), comments, text chunks, XMP and anything after the
// end of the image; null when the file cannot be read as the type it is. The pixels are not decoded or changed.
export function stripPhotoMetadata(bytes: Buffer, mime: PhotoMime): Buffer | null {
  try {
    return mime === 'image/jpeg'
      ? stripJpeg(bytes)
      : mime === 'image/png'
        ? stripPng(bytes)
        : stripWebp(bytes)
  } catch {
    return null
  }
}

// ---- Addresses ----

// True only for a dotted IPv4 address in no private, loopback, link-local, shared, documentation, benchmark,
// multicast or reserved range. Anything else (IPv6 included) is false: the egress path is IPv4 only.
export function isPublicIPv4(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return false
  const p = m.slice(1).map(Number) as [number, number, number, number]
  if (p.some((n, i) => n > 255 || String(n) !== m[i + 1])) return false
  const [a, b, c] = p
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false
  if (a === 192 && b === 88 && c === 99) return false
  if (a === 192 && b === 168) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  return true
}

const HOST_CHARS = /^[a-z0-9.-]+$/
const looksNumeric = (host: string): boolean => /^[0-9.]+$/.test(host) || host.includes(':')

// The host of the brand's own website (the intake value), lower case without "www."; null when it is not an https
// address of a named host (an IP address, localhost, credentials and a bare name all give null).
export function ownSiteHost(website: string | null | undefined): string | null {
  if (typeof website !== 'string') return null
  let u: URL
  try {
    u = new URL(website.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '') return null
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (!HOST_CHARS.test(host) || looksNumeric(host) || !host.includes('.')) return null
  return host.replace(/^www\./, '')
}

const URL_MAX = 2000

// Plain words about an address that may not be fetched, or null: https only, no user name or password, no port,
// and a host that is the brand's own website or a subdomain of it.
export function photoUrlProblem(raw: string, ownHost: string): string | null {
  if (raw.length > URL_MAX) return 'That address is too long.'
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return 'That is not a web address.'
  }
  if (u.protocol !== 'https:') return 'Use an https address (it starts with https://).'
  if (u.username !== '' || u.password !== '') return 'The address must not hold a user name or a password.'
  if (u.port !== '') return 'The address must not name a port.'
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  const own = ownHost.toLowerCase()
  if (looksNumeric(host) || !(host === own || host.endsWith('.' + own)))
    return `Use an address on your own website (${own}).`
  return null
}

// ---- The product pictures a page names ----

const MAX_FOUND = 6
const attrsOf = (tag: string): Map<string, string> => {
  const found = new Map<string, string>()
  for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
    found.set(m[1]!.toLowerCase(), (m[2] ?? m[3] ?? '').trim())
  return found
}
const OG_IMAGE = new Set(['og:image', 'og:image:url', 'og:image:secure_url'])

function imagesOf(value: unknown, depth = 0): string[] {
  if (depth > 4) return []
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap((v) => imagesOf(v, depth + 1))
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>
    return [o.url, o.contentUrl].filter((v): v is string => typeof v === 'string')
  }
  return []
}
function productImages(node: unknown, depth = 0): string[] {
  if (depth > 6 || node === null || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap((n) => productImages(n, depth + 1))
  const o = node as Record<string, unknown>
  const types = ([] as unknown[]).concat(o['@type'] ?? [])
  return [...(types.includes('Product') ? imagesOf(o.image) : []), ...productImages(o['@graph'], depth + 1)]
}

// The addresses of the product pictures a page names in its og:image tags and in its JSON-LD Product image fields:
// not every picture on the page. Absolute https addresses only, no repeats, at most six.
export function productImageUrls(html: string, pageUrl: string): string[] {
  const raw: string[] = []
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const a = attrsOf(tag)
    const key = (a.get('property') ?? a.get('name') ?? '').toLowerCase()
    if (OG_IMAGE.has(key) && a.get('content')) raw.push(a.get('content')!)
  }
  for (const m of html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      raw.push(...productImages(JSON.parse(m[1]!)))
    } catch {
      // Not JSON: it names nothing.
    }
  }
  const found: string[] = []
  for (const text of raw) {
    try {
      const u = new URL(text, pageUrl)
      if (u.protocol === 'https:' && !found.includes(u.href)) found.push(u.href)
    } catch {
      // Not an address.
    }
  }
  return found.slice(0, MAX_FOUND)
}

// ---- Which photo ----

const STOP = new Set(['the', 'of', 'and', 'for', 'with', 'in', 'by', 'to', 'a', 'an'])
const SIZE = /^\d+(l|ml|g|kg|ltr|pcs|pc)?$/
const tokensOf = (text: string): string[] =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t !== '')
    .map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t))
const subjectTokens = (subject: string): string[] =>
  tokensOf(subject).filter((t) => t.length >= 2 && !STOP.has(t) && !SIZE.test(t))

// The photo of the product a post is about: one whose subject (the product the owner named) has every one of its
// words in the post's own text. The model's pick is honoured only when it is among those; with none, no photo.
export function choosePhoto(
  photos: readonly { id: string; subject: string }[],
  text: string,
  preferredId?: string | null,
): { id: string; how: 'model' | 'subject' } | null {
  const words = new Set(tokensOf(text))
  const matches = photos
    .map((photo) => ({ id: photo.id, tokens: subjectTokens(photo.subject) }))
    .filter((photo) => photo.tokens.length > 0 && photo.tokens.every((t) => words.has(t)))
  if (matches.length === 0) return null
  if (preferredId != null && matches.some((m) => m.id === preferredId))
    return { id: preferredId, how: 'model' }
  let best = matches[0]!
  for (const m of matches) if (m.tokens.length > best.tokens.length) best = m
  return { id: best.id, how: 'subject' }
}
