import { describe, expect, it } from 'vitest'
import {
  choosePhoto,
  isPublicIPv4,
  ownSiteHost,
  photoUrlProblem,
  PHOTO_MAX_BYTES,
  productImageUrls,
  sniffPhoto,
  stripPhotoMetadata,
} from '../src/index.ts'
import { GPS_MARK, makeJpeg, makePng, makeWebp, pngChunk } from './photo-fixtures.ts'

describe('sniffPhoto: the bytes decide the type, never the declaration', () => {
  it('reads the type and the size of a JPEG, a PNG and a WebP of each kind', () => {
    expect(sniffPhoto(makeJpeg(800, 600))).toEqual({ mime: 'image/jpeg', width: 800, height: 600 })
    expect(sniffPhoto(makeJpeg(1024, 768, { progressive: true }))).toEqual({
      mime: 'image/jpeg',
      width: 1024,
      height: 768,
    })
    expect(sniffPhoto(makePng(640, 480))).toEqual({ mime: 'image/png', width: 640, height: 480 })
    expect(sniffPhoto(makeWebp(900, 700))).toEqual({ mime: 'image/webp', width: 900, height: 700 })
    expect(sniffPhoto(makeWebp(900, 700, { lossless: true }))).toEqual({
      mime: 'image/webp',
      width: 900,
      height: 700,
    })
    expect(sniffPhoto(makeWebp(901, 701, { extended: true }))).toEqual({
      mime: 'image/webp',
      width: 901,
      height: 701,
    })
  })
  it('refuses everything that is not one of the three, whatever it is called', () => {
    for (const bytes of [
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
      Buffer.from('GIF89a\x01\x00\x01\x00'),
      Buffer.from('%PDF-1.7 hello'),
      Buffer.from('<html><body>hello</body></html>'),
      Buffer.from('MZ\x90\x00 an executable'),
      Buffer.alloc(0),
      Buffer.from([0xff, 0xd8]),
    ])
      expect(sniffPhoto(bytes)).toBeNull()
  })
  it('refuses a file that starts right but has no readable size, or is animated, or is absurdly large in pixels', () => {
    expect(sniffPhoto(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xd9]))).toBeNull()
    expect(
      sniffPhoto(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('junk')])),
    ).toBeNull()
    expect(sniffPhoto(makeWebp(800, 600, { animated: true }))).toBeNull()
    expect(sniffPhoto(makePng(30000, 20000))).toBeNull()
    expect(sniffPhoto(makePng(100, 80))).toBeNull()
  })
  it('does not crash on truncated or hostile input', () => {
    const jpeg = makeJpeg()
    for (let cut = 0; cut < jpeg.length; cut += 7) sniffPhoto(jpeg.subarray(0, cut))
    const png = makePng()
    for (let cut = 0; cut < png.length; cut += 5) sniffPhoto(png.subarray(0, cut))
    expect(PHOTO_MAX_BYTES).toBe(1_572_864)
  })
})

describe('stripPhotoMetadata: the location and the camera never reach the library', () => {
  it('drops the EXIF, the comment and the bytes after the end of a JPEG, and keeps the picture readable', () => {
    const dirty = makeJpeg(800, 600, {
      exif: true,
      comment: 'owner phone',
      icc: true,
      trailing: Buffer.from('HIDDEN'),
    })
    expect(dirty.includes(Buffer.from(GPS_MARK))).toBe(true)
    const clean = stripPhotoMetadata(dirty, 'image/jpeg')!
    expect(clean.includes(Buffer.from(GPS_MARK))).toBe(false)
    expect(clean.includes(Buffer.from('owner phone'))).toBe(false)
    expect(clean.includes(Buffer.from('HIDDEN'))).toBe(false)
    expect(clean.includes(Buffer.from('ICC_PROFILE'))).toBe(true)
    expect(sniffPhoto(clean)).toEqual({ mime: 'image/jpeg', width: 800, height: 600 })
    expect(clean.length).toBeLessThan(dirty.length)
    // The entropy data, with its stuffed byte and restart marker, is kept as it was.
    expect(clean.includes(Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]))).toBe(true)
  })
  it('drops text, time and EXIF chunks of a PNG and the bytes after IEND', () => {
    const dirty = Buffer.concat([
      makePng(800, 600, [
        { type: 'tEXt', data: Buffer.from('Comment\0' + GPS_MARK) },
        { type: 'eXIf', data: Buffer.from(GPS_MARK) },
        { type: 'tIME', data: Buffer.alloc(7) },
        { type: 'gAMA', data: Buffer.alloc(4, 1) },
      ]),
      Buffer.from('TRAILER'),
    ])
    const clean = stripPhotoMetadata(dirty, 'image/png')!
    expect(clean.includes(Buffer.from(GPS_MARK))).toBe(false)
    expect(clean.includes(Buffer.from('TRAILER'))).toBe(false)
    expect(clean.includes(Buffer.from('gAMA'))).toBe(true)
    expect(sniffPhoto(clean)).toEqual({ mime: 'image/png', width: 800, height: 600 })
  })
  it('drops the EXIF and XMP chunks of a WebP, clears their flags and fixes the length', () => {
    const dirty = makeWebp(800, 600, { exif: true, xmp: true })
    const clean = stripPhotoMetadata(dirty, 'image/webp')!
    expect(clean.includes(Buffer.from(GPS_MARK))).toBe(false)
    expect(clean.readUInt32LE(4)).toBe(clean.length - 8)
    expect(clean.subarray(12, 16).toString()).toBe('VP8X')
    expect(clean[20]! & 0x0c).toBe(0)
    expect(sniffPhoto(clean)).toEqual({ mime: 'image/webp', width: 800, height: 600 })
  })
  it('leaves a file with nothing to remove byte for byte as it was, and refuses what it cannot read', () => {
    const png = makePng()
    expect(stripPhotoMetadata(png, 'image/png')!.equals(png)).toBe(true)
    expect(stripPhotoMetadata(Buffer.from('garbage'), 'image/png')).toBeNull()
    expect(stripPhotoMetadata(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x20]), 'image/jpeg')).toBeNull()
    expect(stripPhotoMetadata(pngChunk('IEND', Buffer.alloc(0)), 'image/png')).toBeNull()
  })
})

describe('isPublicIPv4', () => {
  it('refuses private, loopback, link-local, shared, reserved and multicast ranges', () => {
    for (const ip of [
      '0.0.0.0',
      '10.0.0.1',
      '10.255.255.255',
      '100.64.0.1',
      '100.127.255.254',
      '127.0.0.1',
      '127.1.2.3',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.0.0.8',
      '192.0.2.5',
      '192.168.1.1',
      '198.18.0.1',
      '198.19.255.255',
      '198.51.100.7',
      '203.0.113.9',
      '224.0.0.1',
      '239.255.255.255',
      '240.0.0.1',
      '255.255.255.255',
    ])
      expect(isPublicIPv4(ip), ip).toBe(false)
  })
  it('accepts public addresses, and refuses what is not an IPv4 address', () => {
    for (const ip of ['8.8.8.8', '104.21.9.9', '172.15.0.1', '172.32.0.1', '100.63.255.255', '1.1.1.1'])
      expect(isPublicIPv4(ip), ip).toBe(true)
    for (const ip of [
      '::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '2606:4700::1',
      'localhost',
      '1.2.3',
      '1.2.3.4.5',
      '01.2.3.4',
      '256.1.1.1',
      '1.2.3.4 ',
      '',
    ])
      expect(isPublicIPv4(ip), ip).toBe(false)
  })
})

describe('ownSiteHost and photoUrlProblem: only the brand own website', () => {
  it('takes the host of the intake website, without www.', () => {
    expect(ownSiteHost('https://11oils.com')).toBe('11oils.com')
    expect(ownSiteHost('https://www.11oils.com/about?x=1')).toBe('11oils.com')
    expect(ownSiteHost('HTTPS://Shop.Example.IN/')).toBe('shop.example.in')
    expect(ownSiteHost('11oils.com')).toBeNull()
    expect(ownSiteHost('http://11oils.com')).toBeNull()
    expect(ownSiteHost('https://127.0.0.1/')).toBeNull()
    expect(ownSiteHost('https://localhost/')).toBeNull()
    expect(ownSiteHost('https://user:pw@11oils.com/')).toBeNull()
    expect(ownSiteHost(null)).toBeNull()
    expect(ownSiteHost('not a url')).toBeNull()
  })
  it('accepts an https address on the host or a subdomain of it', () => {
    for (const url of [
      'https://11oils.com/product/Water-Marks-Remover-1L',
      'https://www.11oils.com/a.jpg',
      'https://cdn.11oils.com/a.jpg?v=3',
      'https://a.b.11oils.com/x',
      'https://11OILS.com./x',
    ])
      expect(photoUrlProblem(url, '11oils.com'), url).toBeNull()
  })
  it('refuses every other address, each in plain words', () => {
    const refused: [string, RegExp][] = [
      ['http://11oils.com/a.jpg', /https/i],
      ['ftp://11oils.com/a.jpg', /https/i],
      ['https://user:pw@11oils.com/a.jpg', /user name|password/i],
      ['https://11oils.com:8443/a.jpg', /port/i],
      ['https://evil.com/a.jpg', /website/i],
      ['https://11oils.com.evil.com/a.jpg', /website/i],
      ['https://evil-11oils.com/a.jpg', /website/i],
      ['https://notll11oils.com/a.jpg', /website/i],
      ['https://127.0.0.1/a.jpg', /website/i],
      ['https://[::1]/a.jpg', /website/i],
      ['https://2130706433/a.jpg', /website/i],
      ['https://localhost/a.jpg', /website/i],
      ['//11oils.com/a.jpg', /address/i],
      ['not a url', /address/i],
      ['https://11oils.com/' + 'a'.repeat(2100), /long/i],
    ]
    for (const [url, words] of refused) expect(photoUrlProblem(url, '11oils.com'), url).toMatch(words)
  })
})

describe('productImageUrls: only the images a page names as its product picture', () => {
  const page = 'https://11oils.com/product/Water-Marks-Remover-1L'
  it('reads og:image, in any attribute order, and a relative address against the page', () => {
    const html = `<html><head>
      <meta property="og:image" content="https://11oils.com/img/a.jpg">
      <meta content="/img/b.png" property='og:image'>
      <meta name="twitter:image" content="https://11oils.com/img/not-this.jpg">
      </head><body><img src="https://11oils.com/img/random.jpg"><img src="/logo.png"></body></html>`
    expect(productImageUrls(html, page)).toEqual([
      'https://11oils.com/img/a.jpg',
      'https://11oils.com/img/b.png',
    ])
  })
  it('reads the image of a JSON-LD Product, as a string, a list, an object, in a graph', () => {
    const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`
    expect(productImageUrls(ld({ '@type': 'Product', image: 'https://11oils.com/x.jpg' }), page)).toEqual([
      'https://11oils.com/x.jpg',
    ])
    expect(
      productImageUrls(
        ld({ '@type': 'Product', image: ['/a.jpg', { '@type': 'ImageObject', url: '/b.jpg' }] }),
        page,
      ),
    ).toEqual(['https://11oils.com/a.jpg', 'https://11oils.com/b.jpg'])
    expect(
      productImageUrls(
        ld({
          '@context': 'https://schema.org',
          '@graph': [
            { '@type': ['Thing', 'Product'], image: { url: '/c.jpg' } },
            { '@type': 'Organization', logo: '/logo.png', image: '/org.jpg' },
          ],
        }),
        page,
      ),
    ).toEqual(['https://11oils.com/c.jpg'])
    expect(productImageUrls(ld([{ '@type': 'Product', image: '/d.jpg' }]), page)).toEqual([
      'https://11oils.com/d.jpg',
    ])
  })
  it('ignores broken JSON, other types, and caps the list at 6 without repeats', () => {
    expect(productImageUrls('<script type="application/ld+json">{ not json</script>', page)).toEqual([])
    expect(
      productImageUrls(
        '<script type="application/ld+json">{"@type":"Article","image":"/a.jpg"}</script>',
        page,
      ),
    ).toEqual([])
    const many = Array.from(
      { length: 10 },
      (_, i) => `<meta property="og:image" content="/i${i % 8}.jpg">`,
    ).join('')
    const found = productImageUrls(many, page)
    expect(found).toHaveLength(6)
    expect(new Set(found).size).toBe(6)
  })
  it('gives a string it cannot read as an address no place in the list', () => {
    expect(productImageUrls('<meta property="og:image" content="javascript:alert(1)">', page)).toEqual([])
    expect(productImageUrls('<meta property="og:image" content="data:image/png;base64,AAAA">', page)).toEqual(
      [],
    )
    expect(productImageUrls('<meta property="og:image" content="">', page)).toEqual([])
  })
})

describe('choosePhoto: the photo of the product the post is about, or none', () => {
  const photos = [
    { id: 'a', subject: 'Water Marks Remover 1L' },
    { id: 'b', subject: 'Heavy Duty Degreaser 1L' },
    { id: 'c', subject: 'Degreaser' },
    { id: 'd', subject: '' },
  ]
  it('matches the subject to the words of the post, not to its size or a plural', () => {
    expect(choosePhoto(photos, 'Water Marks Remover removes marks in one wipe')).toEqual({
      id: 'a',
      how: 'subject',
    })
    expect(choosePhoto(photos, 'Our heavy duty degreasers cut grease')).toEqual({ id: 'b', how: 'subject' })
  })
  it('prefers the more specific subject, then the first in the library', () => {
    expect(choosePhoto(photos, 'Heavy Duty Degreaser for the kitchen')?.id).toBe('b')
    expect(choosePhoto([photos[2]!, photos[1]!], 'degreaser')?.id).toBe('c')
  })
  it('uses the model pick only when its subject is named in the post, never a photo of another product', () => {
    expect(choosePhoto(photos, 'Water Marks Remover and Degreaser', 'c')).toEqual({ id: 'c', how: 'model' })
    expect(choosePhoto(photos, 'Water Marks Remover', 'b')).toEqual({ id: 'a', how: 'subject' })
    expect(choosePhoto(photos, 'A story about our founders', 'b')).toBeNull()
    expect(choosePhoto(photos, 'Water Marks Remover', 'not-in-library')).toEqual({ id: 'a', how: 'subject' })
  })
  it('chooses nothing when no subject is named, and never a photo without a subject', () => {
    expect(choosePhoto(photos, 'Happy new year from all of us')).toBeNull()
    expect(choosePhoto([photos[3]!], 'anything at all', 'd')).toBeNull()
    expect(choosePhoto([], 'Water Marks Remover')).toBeNull()
    expect(choosePhoto([{ id: 'x', subject: '1L' }], '1L bottle')).toBeNull()
  })
})
