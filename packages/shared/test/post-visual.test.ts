import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  coloursProblem,
  DEFAULT_POST_COLOURS,
  coloursFor,
  isPostBackground,
  isPostLayout,
  type PostBackground,
  type PostLayout,
  POST_BACKGROUNDS,
  POST_LAYOUTS,
  renderFinishedSvg,
  renderPostSvg,
  visualChangeSchema,
} from '../src/index.ts'

// A small well-formedness check: tags nest and close, attributes are quoted, entities are the five XML ones.
function wellFormed(xml: string): boolean {
  const stack: string[] = []
  const tag = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g
  let last = 0
  for (const m of xml.matchAll(tag)) {
    const between = xml.slice(last, m.index)
    if (/[<>]/.test(between)) return false
    if (/&(?!(amp|lt|gt|quot|apos);)/.test(between)) return false
    last = (m.index ?? 0) + m[0].length
    if (m[1] === '/') {
      if (stack.pop() !== m[2]) return false
    } else if (m[4] !== '/') stack.push(m[2] ?? '')
  }
  return stack.length === 0 && !/[<>]/.test(xml.slice(last))
}

describe('renderPostSvg', () => {
  const svg = renderPostSvg({
    headline: 'Tough <script>alert(1)</script> & proud',
    subline: 'Five "years" of care',
    brandName: "Aztek's",
  })

  it('is a 1080 square', () => {
    expect(svg).toMatch(/^<svg [^>]*width="1080" height="1080" viewBox="0 0 1080 1080"/)
    expect(wellFormed(svg)).toBe(true)
  })

  it('escapes the text it is given', () => {
    expect(svg).not.toContain('<script')
    expect(svg).toContain('&lt;script&gt;')
    expect(svg).toContain('&amp;')
    expect(svg).toContain('&quot;years&quot;')
    expect(svg).toContain('Aztek&apos;s')
  })

  it('refers to nothing outside itself', () => {
    expect(/href|url\(|<image|<style|<foreignObject|@import|src=/i.test(svg)).toBe(false)
    expect(svg.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//)
  })

  it('uses the brand colours when valid and the default when not', () => {
    const own = renderPostSvg({
      headline: 'Hi',
      brandName: 'B',
      colours: { background: '#112233', text: '#ffffff', accent: '#abcdef' },
    })
    expect(own).toContain('fill="#112233"')
    const bad = renderPostSvg({ headline: 'Hi', brandName: 'B', colours: { background: 'red" onload="x' } })
    expect(bad).toContain('fill="#14213d"')
    expect(bad).not.toContain('onload')
  })

  it('wraps a long headline and cuts a word longer than a line, and is pure', () => {
    const long = renderPostSvg({ headline: 'word '.repeat(15) + 'x'.repeat(60), brandName: 'B' })
    expect(long.match(/font-weight="700"/g)?.length).toBeGreaterThan(3)
    expect(wellFormed(long)).toBe(true)
    expect(renderPostSvg({ headline: 'Hi', brandName: 'B' })).toBe(
      renderPostSvg({ headline: 'Hi', brandName: 'B' }),
    )
  })
})

// A 1 by 1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

describe('the M13 picture is unchanged without a photo', () => {
  it('matches the picture taken before M14', () => {
    expect(
      renderPostSvg({
        headline: 'Tough & proud since 1998',
        subline: 'Five years of care',
        brandName: 'Aztek',
      }),
    ).toMatchSnapshot()
    expect(
      renderPostSvg({
        headline: 'Hi',
        brandName: 'B',
        colours: { background: '#112233', text: '#ffffff', accent: '#abcdef' },
      }),
    ).toMatchSnapshot()
  })
  it('is the same with photo null or absent', () => {
    const base = { headline: 'Hi', subline: 'there', brandName: 'B' }
    expect(renderPostSvg({ ...base, photo: null })).toBe(renderPostSvg(base))
  })
})

describe('the photo template', () => {
  const base = { headline: 'Tough <script>alert(1)</script> & proud', subline: 'Five years', brandName: 'B' }
  const photo = { mediaType: 'image/png' as const, base64: PNG }
  const bandTop = (svg: string): number =>
    Number([...svg.matchAll(/<rect x="0" y="(\d+)" width="1080" height="\d+" fill="#14213d"\/>/g)][0]![1])
  const colours = { background: '#14213d', text: '#ffffff', accent: '#fca311' }
  it('places the photo above the text band, so the band never hides the product, and still parses', () => {
    const svg = renderPostSvg({ ...base, photo, colours })
    expect(svg.match(/<image /g)).toHaveLength(1)
    expect(svg).toContain(`href="data:image/png;base64,${PNG}"`)
    const top = bandTop(svg)
    expect(svg).toContain(`<clipPath id="above"><rect x="0" y="0" width="1080" height="${top}"/></clipPath>`)
    expect(svg).toMatch(
      /<image clip-path="url\(#above\)" x="0" y="0" width="1080" height="\d+" preserveAspectRatio="xMidYMid slice"/,
    )
    expect(top).toBeLessThan(1080)
    expect(wellFormed(svg)).toBe(true)
    expect(svg).toMatch(/^<svg [^>]*width="1080" height="1080"/)
  })
  it('is 4:5 for a portrait post, the photo covering the area above the band', () => {
    const svg = renderPostSvg({ ...base, photo, aspect: 'portrait', colours })
    expect(svg).toMatch(/^<svg [^>]*width="1080" height="1350" viewBox="0 0 1080 1350"/)
    expect(svg).toContain(`height="${bandTop(svg)}"/></clipPath>`)
    expect(wellFormed(svg)).toBe(true)
  })
  const imageBox = (svg: string) => {
    const m = svg.match(
      /<image clip-path="url\(#above\)" x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="(\d+)"/,
    )!
    return { x: +m[1]!, y: +m[2]!, w: +m[3]!, h: +m[4]! }
  }
  it('crops a photo of known size to cover the area above the band, centred', () => {
    const svg = renderPostSvg({ ...base, photo: { ...photo, width: 1600, height: 800 }, colours })
    const top = bandTop(svg)
    const box = imageBox(svg)
    expect(box.h).toBe(top)
    expect(box.w).toBe(Math.round(1600 * (top / 800)))
    expect(box.x).toBe(Math.round((1080 - box.w) / 2))
  })
  it.each([1, 2, 3, 4])('keeps the stored width and height for orientation %i', (orientation) => {
    const svg = renderPostSvg({
      ...base,
      photo: { ...photo, width: 1600, height: 800, orientation },
      colours,
    })
    const box = imageBox(svg)
    expect(box.w / box.h).toBeCloseTo(2, 1)
  })
  it.each([5, 6, 7, 8])(
    'swaps the stored width and height for orientation %i (the photo is shown turned)',
    (orientation) => {
      const svg = renderPostSvg({
        ...base,
        photo: { ...photo, width: 1600, height: 800, orientation },
        colours,
      })
      const top = bandTop(svg)
      const box = imageBox(svg)
      // Shown as 800 wide by 1600 tall: it covers the width, so it is taller than the area and cropped top and bottom.
      expect(box.w).toBe(1080)
      expect(box.h).toBe(Math.round(1600 * (1080 / 800)))
      expect(box.y).toBe(Math.round((top - box.h) / 2))
    },
  )
  it('puts the words on a solid band of the brand background, text readable on it', () => {
    const colours = { background: '#14213d', text: '#ffffff', accent: '#fca311' }
    const svg = renderPostSvg({ ...base, photo, colours })
    const band = [...svg.matchAll(/<rect x="0" y="(\d+)" width="1080" height="(\d+)" fill="#14213d"\/>/g)]
    expect(band).toHaveLength(1)
    const [top, height] = [Number(band[0]![1]), Number(band[0]![2])]
    expect(top + height).toBe(1080)
    const ys = [...svg.matchAll(/<text x="\d+" y="(\d+)" font-size="(\d+)"[^>]*fill="(#[0-9a-f]{6})"/g)]
    expect(ys.length).toBeGreaterThanOrEqual(3)
    for (const m of ys) {
      expect(Number(m[1])).toBeGreaterThan(top)
      expect(Number(m[1])).toBeLessThanOrEqual(1080)
    }
    expect(contrastRatio('#ffffff', '#14213d')).toBeGreaterThan(4.5)
    // A fade above the band, drawn with the same colour, so the photo meets the band softly.
    expect(svg).toContain('stop-color="#14213d" stop-opacity="0"')
  })
  it('holds only the photo as a data address: nothing is fetched, nothing runs', () => {
    const svg = renderPostSvg({ ...base, photo: { mediaType: 'image/webp', base64: PNG } })
    for (const m of svg.matchAll(/href="([^"]*)"/g))
      expect(m[1]).toMatch(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/)
    expect(/<script|<style|<foreignObject|@import|xlink|src=|on\w+=/i.test(svg)).toBe(false)
    expect(svg.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//)
    for (const m of svg.matchAll(/url\(([^)]*)\)/g)) expect(m[1]).toMatch(/^#\w+$/)
  })
  it('ignores a photo over the limit, or one that is not base64, or of another type', () => {
    const plain = renderPostSvg(base)
    expect(renderPostSvg({ ...base, photo: { mediaType: 'image/png', base64: 'A'.repeat(2_100_001) } })).toBe(
      plain,
    )
    expect(renderPostSvg({ ...base, photo: { mediaType: 'image/png', base64: 'AA"onload="x' } })).toBe(plain)
    expect(
      renderPostSvg({ ...base, photo: { mediaType: 'image/svg+xml' as 'image/png', base64: PNG } }),
    ).toBe(plain)
    expect(
      renderPostSvg({ ...base, photo: { mediaType: 'image/png', base64: 'A'.repeat(2_100_000) } }),
    ).toContain('<image')
  })
  it('keeps every text escaped in both templates, the brand name and a long headline included', () => {
    for (const p of [null, { mediaType: 'image/jpeg' as const, base64: PNG }]) {
      const svg = renderPostSvg({ ...base, brandName: '<img onerror=x>"B"', photo: p })
      expect(svg).not.toContain('<script')
      expect(svg).not.toContain('<img')
      expect(svg).toContain('&lt;script&gt;')
      expect(wellFormed(svg)).toBe(true)
    }
    const long = renderPostSvg({
      headline: 'word '.repeat(40),
      subline: 'sub '.repeat(40),
      brandName: 'B',
      photo,
    })
    expect(long.match(/font-weight="700"/g)!.length).toBeLessThanOrEqual(3)
  })
})

describe('contrast', () => {
  it('is 21 for black on white and 1 for the same colour', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#336699', '#336699')).toBeCloseTo(1, 5)
  })
  it('refuses an accent that cannot be seen on the background, since the brand name is drawn in it', () => {
    const faint = coloursProblem({ background: '#14213d', text: '#ffffff', accent: '#1a2a4a' })
    expect(faint).toMatch(/accent/i)
    expect(faint).toMatch(/brand name/i)
    // 3 to 1 is enough; the text still needs 4.5.
    expect(coloursProblem({ background: '#14213d', text: '#ffffff', accent: '#fca311' })).toBeNull()
    expect(coloursProblem({ background: '#ffffff', text: '#000000', accent: '#767676' })).toBeNull()
    expect(coloursProblem({ background: '#ffffff', text: '#000000', accent: '#cccccc' })).toMatch(/accent/i)
  })
  it('accepts the standard colours and refuses low contrast and bad values in plain words', () => {
    expect(coloursProblem(DEFAULT_POST_COLOURS)).toBeNull()
    const low = coloursProblem({ background: '#eeeeee', text: '#ffffff', accent: '#000000' })
    expect(low).toMatch(/hard to read/i)
    const bad = coloursProblem({ background: '#14213d', text: 'red', accent: '#fca311' })
    expect(bad).toMatch(/written like #[0-9a-f]{6}/)
    expect(coloursProblem({ background: '#14213d', text: '#ffffff', accent: 'url(x)' })).toMatch(
      /written like #[0-9a-f]{6}/,
    )
  })
})

describe('renderFinishedSvg', () => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
  const svg = renderFinishedSvg({
    mediaType: 'image/png',
    base64: png,
    width: 1080,
    height: 1350,
    aspect: 'portrait',
  })

  it('draws the picture over the whole frame and nothing else: no band, no gradient, no accent line, no text', () => {
    expect(wellFormed(svg)).toBe(true)
    expect(svg).toContain('width="1080" height="1350"')
    expect(svg).toContain(`href="data:image/png;base64,${png}"`)
    expect(svg.match(/<image /g)).toHaveLength(1)
    expect(svg).not.toMatch(/<text|linearGradient|<rect /)
  })

  it('crops a picture of another ratio to cover the frame, and honours its orientation', () => {
    const wide = renderFinishedSvg({
      mediaType: 'image/jpeg',
      base64: png,
      width: 2000,
      height: 1000,
      aspect: 'portrait',
    })
    expect(wide).toContain('height="1350"')
    expect(wide).toContain('width="2700"')
    const turned = renderFinishedSvg({
      mediaType: 'image/jpeg',
      base64: png,
      width: 1350,
      height: 1080,
      orientation: 6,
      aspect: 'portrait',
    })
    expect(turned).toContain('width="1080" height="1350"')
  })

  it('keeps a square frame for a square channel and refuses a bad type or text that is not base64', () => {
    expect(renderFinishedSvg({ mediaType: 'image/png', base64: png, width: 1080, height: 1080 })).toContain(
      'height="1080" viewBox="0 0 1080 1080"',
    )
    expect(() => renderFinishedSvg({ mediaType: 'image/svg+xml' as 'image/png', base64: png })).toThrow()
    expect(() => renderFinishedSvg({ mediaType: 'image/png', base64: 'a"b' })).toThrow()
  })
})

// The picture options chosen by code from fixed lists (R130).
describe('picture backgrounds and layouts', () => {
  const photo = { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=', width: 800, height: 600 }
  const words = { headline: 'Five year warranty', subline: 'On the film', brandName: 'Aztek & Co' }
  const BRANDS = [
    DEFAULT_POST_COLOURS,
    { background: '#ffffff', text: '#000000', accent: '#cc0000' },
    { background: '#777777', text: '#ffffff', accent: '#888888' },
    { background: '#fca311', text: '#000000', accent: '#14213d' },
  ]

  it('keeps the two fixed lists as they are', () => {
    expect([...POST_BACKGROUNDS]).toEqual(['brand', 'light', 'accent', 'navy'])
    expect([...POST_LAYOUTS]).toEqual(['photo_band', 'studio', 'split', 'photo_only'])
    expect(isPostBackground('navy')).toBe(true)
    expect(isPostBackground('red; fill:url(x)')).toBe(false)
    expect(isPostLayout('split')).toBe(true)
    expect(isPostLayout('<script>')).toBe(false)
  })

  it('every background reads: text on it 4.5 or more, the accent 3 or more, for any brand colours', () => {
    for (const brand of BRANDS)
      for (const background of POST_BACKGROUNDS) {
        // The brand's own set is checked when it is saved (coloursProblem); only a set that passed is drawn as it is.
        if (background === 'brand' && coloursProblem(brand) !== null) continue
        const c = coloursFor(brand, background)
        expect(
          contrastRatio(c.text, c.background),
          `${background} ${brand.background}`,
        ).toBeGreaterThanOrEqual(4.5)
        if (background !== 'accent')
          expect(
            contrastRatio(c.accent, c.background),
            `${background} ${brand.accent}`,
          ).toBeGreaterThanOrEqual(3)
      }
  })

  it('brand is the brand colours; the others change the background', () => {
    expect(coloursFor(DEFAULT_POST_COLOURS, 'brand')).toEqual(DEFAULT_POST_COLOURS)
    expect(coloursFor(DEFAULT_POST_COLOURS, 'light').background).toBe('#f8f6f1')
    expect(coloursFor(DEFAULT_POST_COLOURS, 'accent').background).toBe(DEFAULT_POST_COLOURS.accent)
    expect(coloursFor(DEFAULT_POST_COLOURS, 'navy').background).toBe('#0b1d3a')
  })

  it('draws a text card on the chosen background, and the same words without options as always', () => {
    const plain = renderPostSvg({ ...words })
    expect(renderPostSvg({ ...words, background: 'brand', layout: 'photo_band' })).toBe(plain)
    const light = renderPostSvg({ ...words, background: 'light' })
    expect(light).toContain('fill="#f8f6f1"')
    expect(light).not.toBe(plain)
  })

  it.each(POST_LAYOUTS)(
    'layout %s with a photo is well formed, holds the photo once and the words escaped',
    (layout) => {
      for (const aspect of ['square', 'portrait'] as const) {
        const svg = renderPostSvg({ ...words, photo, aspect, layout, background: 'navy' })
        expect(wellFormed(svg), svg).toBe(true)
        expect(svg.match(/<image /g)).toHaveLength(1)
        expect(svg).toContain('Aztek &amp; Co')
        expect(svg).toContain('Five year warranty'.slice(0, 8))
        expect(svg).toContain(`height="${aspect === 'portrait' ? 1350 : 1080}"`)
        expect(svg).not.toMatch(/<script|onload|url\(http/i)
      }
    },
  )

  it('the four layouts differ from each other', () => {
    const drawn = POST_LAYOUTS.map((layout) => renderPostSvg({ ...words, photo, layout }))
    expect(new Set(drawn).size).toBe(4)
  })

  it('studio shows the whole product (meet), split puts the photo on the left half, photo_only keeps one line', () => {
    expect(renderPostSvg({ ...words, photo, layout: 'studio' })).toContain(
      'preserveAspectRatio="xMidYMid meet"',
    )
    expect(renderPostSvg({ ...words, photo, layout: 'split' })).toContain('<rect x="0" y="0" width="540"')
    const long = renderPostSvg({ ...words, headline: 'word '.repeat(30), photo, layout: 'photo_only' })
    expect(long.match(/font-weight="700"/g)).toHaveLength(1)
    expect(long).toContain('…')
  })

  it('a layout that needs a photo with none given draws the text card', () => {
    const svg = renderPostSvg({ ...words, layout: 'studio', background: 'light' })
    expect(svg).not.toContain('<image')
    expect(svg).toContain('fill="#f8f6f1"')
  })

  it('a value outside the lists never reaches the picture and is refused by the reply schema', () => {
    const svg = renderPostSvg({
      ...words,
      photo,
      background: 'red"/><script>' as never,
      layout: '"><script>' as never,
    })
    expect(svg).not.toContain('script')
    expect(visualChangeSchema.safeParse({ background: 'navy', layout: null }).success).toBe(true)
    expect(visualChangeSchema.safeParse({ background: 'purple', layout: null }).success).toBe(false)
    expect(visualChangeSchema.safeParse({ background: null, layout: 'free text' }).success).toBe(false)
    expect(visualChangeSchema.safeParse({ background: null, layout: null, extra: 1 }).success).toBe(false)
  })
})

// What a picture on a photo without transparency looked like before cut-outs existed: pinned by hash so that no
// existing picture changes (a post's picture is stored by the hash of its text).
describe('a photo without transparency is drawn exactly as before', () => {
  const photos = [
    { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=', width: 800, height: 600 },
    {
      mediaType: 'image/jpeg' as const,
      base64: '/9j/4AAQSkZJRg==',
      width: 900,
      height: 1200,
      orientation: 6,
    },
  ]
  const PINNED: [string, string][] = [
    ['0-square-brand-photo_band', '5760eb4660ac2d06'],
    ['0-square-brand-studio', '9ca0f8b2d0ba8c40'],
    ['0-square-brand-split', 'de19d14c36e729f7'],
    ['0-square-brand-photo_only', 'bd96ad2d3ead6d6e'],
    ['0-square-light-photo_band', 'd496cfcb62abf296'],
    ['0-square-light-studio', '83dfc9dcd22bd7ff'],
    ['0-square-light-split', 'cb9d63e9046524c7'],
    ['0-square-light-photo_only', 'a16b75f64a80320d'],
    ['0-square-accent-photo_band', '6f77632eb65e78e2'],
    ['0-square-accent-studio', 'c62def00d12689d0'],
    ['0-square-accent-split', '4b749aab96ad7921'],
    ['0-square-accent-photo_only', '6183f53f8969d36e'],
    ['0-square-navy-photo_band', '312d4c5d7e6a216d'],
    ['0-square-navy-studio', 'ef4001919d5bad91'],
    ['0-square-navy-split', 'a5fa4a1b91495d44'],
    ['0-square-navy-photo_only', 'f1e82cf571c04c58'],
    ['0-portrait-brand-photo_band', '1c52f35d996cf525'],
    ['0-portrait-brand-studio', '9e7b9ee37674f89d'],
    ['0-portrait-brand-split', '6f8946c642d89165'],
    ['0-portrait-brand-photo_only', '5e07d6d57a815e72'],
    ['0-portrait-light-photo_band', '6756b5d9dcbf9096'],
    ['0-portrait-light-studio', '8672a5873a5966df'],
    ['0-portrait-light-split', '2c6e3d904f46072e'],
    ['0-portrait-light-photo_only', 'd0ab59fc5a5a00aa'],
    ['0-portrait-accent-photo_band', '6432898a356b919f'],
    ['0-portrait-accent-studio', 'c66907c65b7ae271'],
    ['0-portrait-accent-split', '644f56e91c0314a8'],
    ['0-portrait-accent-photo_only', '369585790d11fd8e'],
    ['0-portrait-navy-photo_band', 'f4dbf8f85b092a79'],
    ['0-portrait-navy-studio', 'fdef1a8a9626b413'],
    ['0-portrait-navy-split', 'dca186d951a6fddf'],
    ['0-portrait-navy-photo_only', 'c37ee3e846e39222'],
    ['1-square-brand-photo_band', '0bd6218420f4ba5c'],
    ['1-square-brand-studio', '6754fcf31584b62a'],
    ['1-square-brand-split', '927670b5219b35b2'],
    ['1-square-brand-photo_only', 'be50e891bf2cf62e'],
    ['1-square-light-photo_band', 'c1d1a24702c25ee9'],
    ['1-square-light-studio', '909918e62867ee37'],
    ['1-square-light-split', '655ca454db36c784'],
    ['1-square-light-photo_only', 'b6901f4354da8d61'],
    ['1-square-accent-photo_band', '79110b58356d60b0'],
    ['1-square-accent-studio', 'cc2cde3b986b75e6'],
    ['1-square-accent-split', 'b6b9f58a36036640'],
    ['1-square-accent-photo_only', 'c88b5cad2734874d'],
    ['1-square-navy-photo_band', '478d188dfc1ac667'],
    ['1-square-navy-studio', '3af8638468d9132d'],
    ['1-square-navy-split', '253b00bd406e4fb8'],
    ['1-square-navy-photo_only', '7853cebe823e0906'],
    ['1-portrait-brand-photo_band', 'ac2b70e74b27b770'],
    ['1-portrait-brand-studio', '71f82f52ff6c92c9'],
    ['1-portrait-brand-split', '7fdf5317d4e807a9'],
    ['1-portrait-brand-photo_only', 'aaad4a3ce170152a'],
    ['1-portrait-light-photo_band', 'd0a191fcc1ec5d03'],
    ['1-portrait-light-studio', '3d27bd343f46a3c9'],
    ['1-portrait-light-split', '8f8964ddceae306a'],
    ['1-portrait-light-photo_only', 'f165ca17eb29601b'],
    ['1-portrait-accent-photo_band', '8bbcbcb9ad868524'],
    ['1-portrait-accent-studio', 'ec6d14ca38c1a5d7'],
    ['1-portrait-accent-split', '51b3a9c70b3ab583'],
    ['1-portrait-accent-photo_only', '79a853515b3c0b67'],
    ['1-portrait-navy-photo_band', 'ef8d5420065b5797'],
    ['1-portrait-navy-studio', '33dc5db1a4f392a7'],
    ['1-portrait-navy-split', '116833d77c470df9'],
    ['1-portrait-navy-photo_only', '3231db7c8577c4db'],
  ]
  const pinned = new Map(PINNED)
  const draw = (
    photoIndex: number,
    aspect: 'square' | 'portrait',
    background: PostBackground,
    layout: PostLayout,
    extra = {},
  ) =>
    createHash('sha256')
      .update(
        renderPostSvg({
          headline: 'Five year warranty on the film',
          subline: 'Made to last',
          brandName: 'Aztek & Co',
          photo: { ...photos[photoIndex]!, ...extra },
          aspect,
          background,
          layout,
        }),
      )
      .digest('hex')
      .slice(0, 16)
  it('keeps the hash of every photo, aspect, background and layout', () => {
    expect(PINNED).toHaveLength(64)
    for (const [photoIndex] of photos.entries())
      for (const aspect of ['square', 'portrait'] as const)
        for (const background of POST_BACKGROUNDS)
          for (const layout of POST_LAYOUTS) {
            const key = `${photoIndex}-${aspect}-${background}-${layout}`
            expect(draw(photoIndex, aspect, background, layout), key).toBe(pinned.get(key))
            expect(draw(photoIndex, aspect, background, layout, { hasAlpha: false }), key).toBe(
              pinned.get(key),
            )
          }
  })
})

describe('a photo with transparency (a cut-out) is drawn on the chosen background', () => {
  const photo = {
    mediaType: 'image/png' as const,
    base64: 'iVBORw0KGgo=',
    width: 800,
    height: 800,
    hasAlpha: true,
  }
  const words = { headline: 'Five year warranty', subline: 'On the film', brandName: 'Aztek & Co' }
  const imageBox = (svg: string) => {
    const m = /<image x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="(\d+)"/.exec(svg)
    expect(m, svg).not.toBeNull()
    return { x: Number(m![1]), y: Number(m![2]), w: Number(m![3]), h: Number(m![4]) }
  }
  const cases = POST_BACKGROUNDS.flatMap((background) =>
    POST_LAYOUTS.flatMap((layout) =>
      (['square', 'portrait'] as const).map((aspect) => [background, layout, aspect] as const),
    ),
  )

  it.each(cases)(
    '%s %s %s: well formed, the photo once, whole and inside the frame, on the background',
    (background, layout, aspect) => {
      const svg = renderPostSvg({
        ...words,
        photo,
        aspect,
        layout,
        background,
        colours: DEFAULT_POST_COLOURS,
      })
      const frameH = aspect === 'portrait' ? 1350 : 1080
      expect(wellFormed(svg), svg).toBe(true)
      expect(svg.match(/<image /g)).toHaveLength(1)
      // Never cropped: shown whole (meet), never sliced, never clipped to the band area.
      expect(svg).toContain('preserveAspectRatio="xMidYMid meet"')
      expect(svg).not.toContain('slice')
      expect(svg).not.toContain('url(#above)')
      expect(svg).not.toContain('url(#left)')
      const box = imageBox(svg)
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.w).toBeLessThanOrEqual(1080)
      expect(box.y + box.h).toBeLessThanOrEqual(frameH)
      expect(box.w / box.h).toBeCloseTo(1, 1)
      // The chosen background is the card behind it, and the lift (shadow) is on the photo.
      expect(svg).toContain(
        `<rect width="1080" height="${frameH}" fill="${coloursFor(DEFAULT_POST_COLOURS, background).background}"/>`,
      )
      expect(svg).toContain('filter="url(#lift)"')
      expect(svg).toContain('<ellipse')
      expect(svg).toContain('Aztek &amp; Co')
      expect(svg).not.toMatch(/<script|onload|url\(http/i)
    },
  )

  it('photo_band: about 80 percent of the area above the band, centred, clear of the words', () => {
    for (const aspect of ['square', 'portrait'] as const) {
      const svg = renderPostSvg({ ...words, photo, aspect, layout: 'photo_band' })
      const top = Number(/<rect x="0" y="(\d+)" width="1080" height="\d+" fill="#14213d"\/>/.exec(svg)![1])
      const box = imageBox(svg)
      expect(box.h).toBeGreaterThan(top * 0.74)
      expect(box.h).toBeLessThanOrEqual(Math.round(top * 0.8))
      expect(box.y + box.h).toBeLessThanOrEqual(top)
      expect(box.x + box.w / 2).toBe(540)
      expect(Math.abs(box.y + box.h / 2 - top / 2)).toBeLessThanOrEqual(2)
    }
  })

  it('split: inside the left half; studio: inside the panel; photo_only: above the foot strip', () => {
    expect(
      imageBox(renderPostSvg({ ...words, photo, layout: 'split' })).x +
        imageBox(renderPostSvg({ ...words, photo, layout: 'split' })).w,
    ).toBeLessThanOrEqual(540)
    const studio = renderPostSvg({ ...words, photo, layout: 'studio', aspect: 'portrait' })
    const panel = /<rect x="90" y="(\d+)" width="900" height="(\d+)" rx="28"/.exec(studio)!
    const box = imageBox(studio)
    expect(box.y).toBeGreaterThanOrEqual(Number(panel[1]))
    expect(box.y + box.h).toBeLessThanOrEqual(Number(panel[1]) + Number(panel[2]))
    const only = renderPostSvg({ ...words, photo, layout: 'photo_only' })
    expect(imageBox(only).y + imageBox(only).h).toBeLessThanOrEqual(1080 - 110)
  })

  it('keeps the shape of a photo that is not square, and swaps width and height for a turned one', () => {
    const wide = imageBox(
      renderPostSvg({ ...words, photo: { ...photo, width: 1200, height: 600 }, layout: 'photo_only' }),
    )
    expect(wide.w / wide.h).toBeCloseTo(2, 1)
    expect(wide.x + wide.w).toBeLessThanOrEqual(1080)
    const turned = imageBox(
      renderPostSvg({
        ...words,
        photo: { ...photo, mediaType: 'image/jpeg', width: 1200, height: 600, orientation: 6 },
        layout: 'photo_only',
      }),
    )
    expect(turned.w / turned.h).toBeCloseTo(0.5, 1)
  })

  it('on a pale background the photo gets a darker outline and shadow, so a white bottle still reads', () => {
    const light = renderPostSvg({ ...words, photo, background: 'light' })
    expect(light).toContain('<feMorphology')
    const navy = renderPostSvg({ ...words, photo, background: 'navy' })
    expect(navy).not.toContain('<feMorphology')
    expect(navy).toContain('<feGaussianBlur')
  })

  it('is different from the same photo without transparency, and without a photo it is the text card', () => {
    const plain = renderPostSvg({ ...words, photo: { ...photo, hasAlpha: false }, background: 'light' })
    expect(plain).toContain('slice')
    expect(plain).not.toContain('filter=')
    expect(renderPostSvg({ ...words, photo, background: 'light' })).not.toBe(plain)
    expect(renderPostSvg({ ...words, photo: { ...photo, base64: 'not base64 !' } })).not.toContain('<image')
    expect(renderPostSvg({ ...words, photo: null })).not.toContain('<image')
  })
})
