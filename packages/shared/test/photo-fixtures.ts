import { crc32, deflateSync } from 'node:zlib'

// Tiny pictures built by hand for the tests: the bytes have the right structure (so a reader that looks at the
// headers and the chunks sees what a real file shows) but no pixels are drawn.

const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0)
  return b
}
const u16 = (n: number): Buffer => {
  const b = Buffer.alloc(2)
  b.writeUInt16BE(n)
  return b
}

export function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  return Buffer.concat([u32(data.length), body, u32(crc32(body))])
}

// `colorType` is the PNG colour type: 2 is plain colour (the default), 6 colour with an alpha channel, 4 grey with
// alpha, 3 a palette.
export function makePng(
  width = 800,
  height = 600,
  extra: { type: string; data: Buffer }[] = [],
  colorType = 2,
): Buffer {
  const ihdr = Buffer.concat([u32(width), u32(height), Buffer.from([8, colorType, 0, 0, 0])])
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', ihdr),
    ...extra.map((c) => pngChunk(c.type, c.data)),
    pngChunk('IDAT', Buffer.from('pixels-are-not-drawn')),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const segment = (marker: number, data: Buffer): Buffer =>
  Buffer.concat([Buffer.from([0xff, marker]), u16(data.length + 2), data])

export const GPS_MARK = 'GPS-LATITUDE-12.97-LONGITUDE-77.59'

export function makeJpeg(
  width = 800,
  height = 600,
  options: {
    exif?: boolean
    orientation?: number
    comment?: string
    icc?: boolean
    trailing?: Buffer
    progressive?: boolean
  } = {},
): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])]
  parts.push(segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')))
  if (options.exif)
    parts.push(segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from(GPS_MARK)])))
  if (options.orientation !== undefined) {
    // A real EXIF: orientation, a Make string that holds the place mark, in either byte order.
    const little = options.orientation % 2 === 0
    const w16 = (n: number) => (little ? Buffer.from([n & 255, n >> 8]) : u16(n))
    const w32 = (n: number) => {
      const x = Buffer.alloc(4)
      if (little) x.writeUInt32LE(n)
      else x.writeUInt32BE(n)
      return x
    }
    const make = Buffer.from(GPS_MARK + '\0', 'latin1')
    const ifdAt = 8
    const dataAt = ifdAt + 2 + 2 * 12 + 4
    const tiff = Buffer.concat([
      Buffer.from(little ? 'II' : 'MM', 'latin1'),
      w16(42),
      w32(ifdAt),
      w16(2),
      w16(0x010f),
      w16(2),
      w32(make.length),
      w32(dataAt),
      w16(0x0112),
      w16(3),
      w32(1),
      w16(options.orientation),
      w16(0),
      w32(0),
      make,
    ])
    parts.push(segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])))
  }
  if (options.icc) parts.push(segment(0xe2, Buffer.from('ICC_PROFILE\0\x01\x01profile-bytes', 'latin1')))
  if (options.comment !== undefined) parts.push(segment(0xfe, Buffer.from(options.comment)))
  parts.push(segment(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 8)])))
  parts.push(
    segment(
      options.progressive ? 0xc2 : 0xc0,
      Buffer.concat([Buffer.from([8]), u16(height), u16(width), Buffer.from([1, 1, 0x11, 0])]),
    ),
  )
  parts.push(segment(0xc4, Buffer.concat([Buffer.from([0x00]), Buffer.alloc(16, 0), Buffer.from([0])])))
  parts.push(segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])))
  // Entropy-coded data: a stuffed 0xFF (FF 00) and a restart marker must not end it.
  parts.push(Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]))
  parts.push(Buffer.from([0xff, 0xd9]))
  if (options.trailing) parts.push(options.trailing)
  return Buffer.concat(parts)
}

const le32 = (n: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
const le24 = (n: number): Buffer => Buffer.from([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff])
const riffChunk = (type: string, data: Buffer): Buffer =>
  Buffer.concat([
    Buffer.from(type, 'latin1'),
    le32(data.length),
    data,
    data.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0),
  ])

export function makeWebp(
  width = 800,
  height = 600,
  options: {
    exif?: boolean
    xmp?: boolean
    animated?: boolean
    lossless?: boolean
    extended?: boolean
    // With transparency: the VP8X alpha flag and, for a lossy picture, an ALPH chunk; a lossless one sets its own bit.
    alpha?: boolean
  } = {},
): Buffer {
  const chunks: Buffer[] = []
  const extended =
    options.extended ||
    options.exif ||
    options.xmp ||
    options.animated ||
    (options.alpha && !options.lossless)
  if (extended) {
    const flags =
      (options.alpha ? 0x10 : 0) |
      (options.exif ? 0x08 : 0) |
      (options.xmp ? 0x04 : 0) |
      (options.animated ? 0x02 : 0)
    chunks.push(
      riffChunk('VP8X', Buffer.concat([Buffer.from([flags, 0, 0, 0]), le24(width - 1), le24(height - 1)])),
    )
  }
  if (options.lossless) {
    const bits = (width - 1) | ((height - 1) << 14) | (options.alpha ? 1 << 28 : 0)
    chunks.push(riffChunk('VP8L', Buffer.concat([Buffer.from([0x2f]), le32(bits), Buffer.from('xx')])))
  } else {
    if (options.alpha) chunks.push(riffChunk('ALPH', Buffer.from('alpha-plane')))
    const frame = Buffer.concat([
      Buffer.from([0x10, 0x00, 0x00, 0x9d, 0x01, 0x2a]),
      Buffer.from([width & 0xff, (width >> 8) & 0x3f, height & 0xff, (height >> 8) & 0x3f]),
      Buffer.from('pixels'),
    ])
    chunks.push(riffChunk('VP8 ', frame))
  }
  if (options.exif) chunks.push(riffChunk('EXIF', Buffer.from(GPS_MARK)))
  if (options.xmp) chunks.push(riffChunk('XMP ', Buffer.from('<x:xmpmeta>' + GPS_MARK + '</x:xmpmeta>')))
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks])
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), le32(body.length), body])
}

// A real RGBA PNG with real pixels: a white bottle with a dark label on a fully transparent ground, the way a
// cut-out photo is. Small when compressed (almost every pixel is the same), so a test can add it to a library.
export function makeTransparentPng(size = 800): Buffer {
  const row = size * 4 + 1
  const raw = Buffer.alloc(row * size)
  const inside = (x: number, y: number): boolean => {
    const u = x / size
    const v = y / size
    if (v >= 0.05 && v < 0.14) return u >= 0.4 && u < 0.6 // the cap
    if (v >= 0.14 && v < 0.3) return u >= 0.42 && u < 0.58 // the neck
    if (v >= 0.3 && v < 0.95) {
      const corner = v > 0.89 ? Math.max(0, v - 0.89) * 2 : v < 0.36 ? Math.max(0, 0.36 - v) * 2 : 0
      return u >= 0.3 + corner && u < 0.7 - corner
    }
    return false
  }
  for (let y = 0; y < size; y++) {
    raw[y * row] = 0
    for (let x = 0; x < size; x++) {
      const at = y * row + 1 + x * 4
      if (!inside(x, y)) continue
      const label = y / size >= 0.5 && y / size < 0.72
      const shade = Math.round(255 - 40 * Math.abs(x / size - 0.45) * 2)
      const value = label ? 34 : shade
      raw[at] = value
      raw[at + 1] = value
      raw[at + 2] = value
      raw[at + 3] = 255
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 6, 0, 0, 0])])),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}
