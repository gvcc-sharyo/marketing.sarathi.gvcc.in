// The brand's photo library: pure rules, no I/O. The type of a file is what its bytes say (never what it was
// called or declared); metadata is cut out without touching the picture; addresses are judged by text; and the
// photo of a post is chosen by the product it shows.

export const PHOTO_MAX_BYTES = 1_572_864
// A finished picture (a Canva export at 1080 by 1350 is about 1 to 2 MB) may be larger than a photo.
export const FINISHED_MAX_BYTES = 3_145_728
export const PHOTO_MAX_LIVE = 40
// Photos kept in all, in force and retired (a retired photo stays while a post version may show it).
export const PHOTO_MAX_STORED = 100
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
  let size: { width: number; height: number } | null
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

// ---- Transparency: read from the format flags, never by decoding ----

// True when the file says it carries transparency: a PNG of colour type 4 or 6, or one with a tRNS chunk before its
// pixels; a WebP with the VP8X alpha flag, an ALPH chunk or the lossless alpha bit. A cheap, deterministic check of
// the flags (pixels are not read, so a picture that holds an alpha channel but is fully opaque counts as having
// one). It reads only the start of the file, so the first 64 KB of a stored picture are enough.
export function photoHasAlpha(bytes: Uint8Array): boolean {
  try {
    const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)
    const mime = kindOf(b)
    if (mime === 'image/png') {
      if (b.length < 26) return false
      const colorType = b[25]!
      if (colorType === 4 || colorType === 6) return true
      let i = 8
      while (i + 8 <= b.length) {
        const type = ascii(b, i + 4, 4)
        if (type === 'tRNS') return true
        if (type === 'IDAT' || type === 'IEND') return false
        i += 12 + u32be(b, i)
      }
      return false
    }
    if (mime === 'image/webp') {
      let i = 12
      while (i + 8 <= b.length) {
        const type = ascii(b, i, 4)
        const len = u32le(b, i + 4)
        if (type === 'ALPH') return true
        if (type === 'VP8X' && i + 9 <= b.length && (b[i + 8]! & 0x10) !== 0) return true
        if (
          type === 'VP8L' &&
          i + 13 <= b.length &&
          b[i + 8] === 0x2f &&
          ((u32le(b, i + 9) >>> 28) & 1) === 1
        )
          return true
        i += 8 + len + (len % 2)
      }
    }
    return false
  } catch {
    return false
  }
}

// ---- Metadata: removed by copying only what draws the picture ----

// The EXIF Orientation of a JPEG (1 to 8; 1 when there is none or it cannot be read). It is the one tag kept, because
// without it a phone photo taken upright shows on its side.
export function photoOrientation(bytes: Uint8Array): number {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)
  if (kindOf(b) !== 'image/jpeg') return 1
  let i = 2
  while (i + 3 < b.length && b[i] === 0xff) {
    const m = b[i + 1]!
    if (m === 0xff) {
      i += 1
      continue
    }
    if (m === 0xd9 || m === 0xda) return 1
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2
      continue
    }
    const len = u16be(b, i + 2)
    if (len < 2 || i + 2 + len > b.length) return 1
    if (m === 0xe1) {
      const found = orientationOfExif(b.subarray(i + 4, i + 2 + len))
      if (found !== null) return found
    }
    i += 2 + len
  }
  return 1
}

function orientationOfExif(d: Buffer): number | null {
  if (d.length < 14 || d.subarray(0, 6).toString('latin1') !== 'Exif\0\0') return null
  const t = d.subarray(6)
  const little = t.toString('latin1', 0, 2) === 'II'
  if (!little && t.toString('latin1', 0, 2) !== 'MM') return null
  const u16 = (o: number) => (o + 2 <= t.length ? (little ? t.readUInt16LE(o) : t.readUInt16BE(o)) : -1)
  const u32 = (o: number) => (o + 4 <= t.length ? (little ? t.readUInt32LE(o) : t.readUInt32BE(o)) : -1)
  if (u16(2) !== 42) return null
  const ifd = u32(4)
  if (ifd < 8) return null
  const count = u16(ifd)
  if (count < 1 || count > 200) return null
  for (let n = 0; n < count; n++) {
    const e = ifd + 2 + n * 12
    if (u16(e) === 0x0112 && u16(e + 2) === 3 && u32(e + 4) === 1) {
      const v = u16(e + 8)
      return v >= 1 && v <= 8 ? v : null
    }
  }
  return null
}

// The smallest EXIF that holds an orientation and nothing else (34 bytes, byte for byte).
function orientationSegment(orientation: number): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xe1, 0x00, 0x22]),
    Buffer.from('Exif\0\0', 'latin1'),
    Buffer.from('4d4d002a00000008', 'hex'), // "MM", 42, the first directory at 8
    Buffer.from([0x00, 0x01]), // one entry
    Buffer.from([0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00]),
    Buffer.from([0x00, 0x00, 0x00, 0x00]), // no next directory
  ])
}

const ICC = 'ICC_PROFILE\0'
function stripJpeg(b: Buffer): Buffer | null {
  const out: Buffer[] = [Buffer.from([0xff, 0xd8])]
  const orientation = photoOrientation(b)
  let pending: Buffer | null = orientation > 1 ? orientationSegment(orientation) : null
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
    // The orientation goes right after the JFIF header, before anything that draws.
    if (pending !== null && m !== 0xe0) {
      out.push(pending)
      pending = null
    }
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
// and a host that is the brand's own website or a subdomain of it. For a picture (not a page) the brand's image host
// is allowed too, that exact host and nothing under it.
export function photoUrlProblem(
  raw: string,
  ownHost: string,
  imageHost: string | null = null,
): string | null {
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
  if (looksNumeric(host)) return `Use an address on your own website (${own}).`
  if (host === own || host.endsWith('.' + own)) return null
  if (imageHost !== null && host === imageHost.toLowerCase()) return null
  return imageHost === null
    ? `Use an address on your own website (${own}).`
    : `Use an address on your own website (${own}) or on your image host (${imageHost}).`
}

// ---- The brand's image host: where its product pictures are kept when that is not its own website ----

// Names many unrelated people share. A host that is exactly one of these is refused (the picture could be anyone's);
// a host of one's own under one of them, such as pub-<id>.r2.dev or shop.github.io, is fine.
export const SHARED_PLATFORM_HOSTS: readonly string[] = [
  'r2.dev',
  'r2.cloudflarestorage.com',
  'amazonaws.com',
  's3.amazonaws.com',
  'cloudfront.net',
  'github.io',
  'githubusercontent.com',
  'raw.githubusercontent.com',
  'pages.dev',
  'workers.dev',
  'vercel.app',
  'netlify.app',
  'herokuapp.com',
  'firebaseapp.com',
  'web.app',
  'appspot.com',
  'blob.core.windows.net',
  'azurewebsites.net',
  'googleusercontent.com',
  'storage.googleapis.com',
  'googleapis.com',
  'imgur.com',
  'i.imgur.com',
  'wixstatic.com',
  'squarespace.com',
  'shopify.com',
  'cdn.shopify.com',
  'wordpress.com',
  'blogspot.com',
  'fbcdn.net',
  'cdninstagram.com',
  'dropboxusercontent.com',
  'ngrok.io',
  'trycloudflare.com',
  'onrender.com',
  'fly.dev',
  'surge.sh',
  'glitch.me',
  'repl.co',
]

const PRIVATE_SUFFIXES = [
  '.internal',
  '.local',
  '.localhost',
  '.lan',
  '.home',
  '.corp',
  '.intranet',
  '.test',
  '.invalid',
  '.example',
]

// The image host as it is kept (lower case, punycode), or the plain reason it is refused. The owner may type the bare
// host or an https address of it. Only the host is kept, exact: never a path, port, user, or the names under it.
export function normaliseImageHost(raw: string): { host: string } | { problem: string } {
  const text = raw.trim()
  if (text === '') return { problem: 'Type the address of the place your pictures are kept.' }
  if (text.length > 253) return { problem: 'That address is too long.' }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^https:\/\//i.test(text))
    return { problem: 'Use an https address (it starts with https://), or just the host name.' }
  let u: URL
  try {
    u = new URL(/^https:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return { problem: 'That is not a host name.' }
  }
  if (u.username !== '' || u.password !== '')
    return { problem: 'The address must not hold a user name or a password.' }
  if (u.port !== '') return { problem: 'The address must not name a port.' }
  if (
    u.pathname !== '/' ||
    u.search !== '' ||
    u.hash !== '' ||
    /[/?#]/.test(text.replace(/^https:\/\//i, '').replace(/\/$/, ''))
  )
    return { problem: 'Give only the host name, without a folder or anything after it.' }
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[') || looksNumeric(host)) return { problem: 'Use a host name, not a number.' }
  if (!HOST_CHARS.test(host) || !host.includes('.') || host.length < 4)
    return { problem: 'That is not a host name (it needs a dot, such as images.example.com).' }
  if (host === 'localhost' || PRIVATE_SUFFIXES.some((x) => host.endsWith(x)))
    return { problem: 'That is not a public host name.' }
  if (SHARED_PLATFORM_HOSTS.includes(host))
    return {
      problem: `${host} is shared by many people. Use your own host name under it, such as pub-12345.r2.dev.`,
    }
  return { host }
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
  // The data blocks are found by plain scanning (indexOf), never by a pattern that can backtrack on a hostile page.
  const lower = html.toLowerCase()
  let at = 0
  for (let n = 0; n < 200; n++) {
    const open = lower.indexOf('<script', at)
    if (open === -1) break
    const openEnd = lower.indexOf('>', open)
    if (openEnd === -1) break
    const close = lower.indexOf('</script', openEnd)
    const end = close === -1 ? lower.length : close
    const attributes = attrsOf(html.slice(open, openEnd + 1))
    if ((attributes.get('type') ?? '').toLowerCase() === 'application/ld+json') {
      try {
        raw.push(...productImages(JSON.parse(html.slice(openEnd + 1, end))))
      } catch {
        // Not JSON: it names nothing.
      }
    }
    at = close === -1 ? lower.length : close + 8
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

// Pack sizes written the usual ways (1L, 1 l, 1 ltr, 1 litre, 1000ml, 1000 ml, 2.5 kg) come out as one form each, so
// 1L and 1000 ml are the same size and 1L and 5L are not.
const SIZE_IN_TEXT =
  /(\d+(?:[.,]\d+)?)\s*(ml|millilitres?|milliliters?|ltrs?|litres?|liters?|l|kg|kgs|grams?|gm|g|pcs?|pieces?)(?![a-z0-9])/gi
export function packSizes(text: string): string[] {
  const found = new Set<string>()
  for (const m of text.toLowerCase().matchAll(SIZE_IN_TEXT)) {
    const amount = Number(m[1]!.replace(',', '.'))
    if (!Number.isFinite(amount) || amount <= 0) continue
    const unit = m[2]!
    if (/^(ml|milli)/.test(unit)) found.add(`${Math.round(amount)}ml`)
    else if (/^(l|ltr|litre|liter)/.test(unit)) found.add(`${Math.round(amount * 1000)}ml`)
    else if (/^(kg)/.test(unit)) found.add(`${Math.round(amount * 1000)}g`)
    else if (/^(g|gm|gram)/.test(unit)) found.add(`${Math.round(amount)}g`)
    else found.add(`${Math.round(amount)}pcs`)
  }
  return [...found]
}

// The photo of the product a post is about: one whose subject (the product the owner named) has every one of its
// words in the post's own text. A photo of a pack size the text does not name is refused when the text names another
// size (a 5L photo never goes on a 1L post). Among the photos that fit, the one whose product is named in
// `priorityText` (the slot's topic and the picture's headline) comes before one named only by the facts, then the
// one of the same size, then the one with more words. The model's pick is honoured only when it is among those that
// fit; with none, no photo.
export function choosePhoto(
  photos: readonly { id: string; subject: string; hasAlpha?: boolean }[],
  text: string,
  preferredId?: string | null,
  priorityText = '',
): { id: string; how: 'model' | 'subject' } | null {
  const words = new Set(tokensOf(text + ' ' + priorityText))
  const priorityWords = new Set(tokensOf(priorityText))
  const sizesNamed = packSizes(text + ' ' + priorityText)
  const matches = photos
    .map((photo) => ({
      id: photo.id,
      tokens: subjectTokens(photo.subject),
      sizes: packSizes(photo.subject),
      alpha: photo.hasAlpha === true ? 1 : 0,
    }))
    .filter((photo) => photo.tokens.length > 0 && photo.tokens.every((t) => words.has(t)))
    .filter(
      (photo) =>
        photo.sizes.length === 0 ||
        sizesNamed.length === 0 ||
        photo.sizes.some((z) => sizesNamed.includes(z)),
    )
    .map((photo) => ({
      ...photo,
      inPriority: photo.tokens.every((t) => priorityWords.has(t)) ? 1 : 0,
      sameSize: photo.sizes.length > 0 && photo.sizes.some((z) => sizesNamed.includes(z)) ? 1 : 0,
    }))
  if (matches.length === 0) return null
  if (preferredId != null && matches.some((m) => m.id === preferredId)) {
    // The writer does not know which photos have transparency: when its pick has none and the library holds a cut-out
    // of the very same product (the same words and sizes), the cut-out takes its place.
    const picked = matches.find((m) => m.id === preferredId)!
    const cutOut =
      picked.alpha === 1
        ? undefined
        : matches.find(
            (m) =>
              m.alpha === 1 &&
              m.tokens.length === picked.tokens.length &&
              m.tokens.every((t) => picked.tokens.includes(t)) &&
              m.sizes.join() === picked.sizes.join(),
          )
    return cutOut ? { id: cutOut.id, how: 'subject' } : { id: preferredId, how: 'model' }
  }
  let best = matches[0]!
  for (const m of matches) {
    const better =
      m.inPriority !== best.inPriority
        ? m.inPriority > best.inPriority
        : m.sameSize !== best.sameSize
          ? m.sameSize > best.sameSize
          : m.alpha !== best.alpha
            ? m.alpha > best.alpha
            : m.tokens.length > best.tokens.length
    if (better) best = m
  }
  return { id: best.id, how: 'subject' }
}
