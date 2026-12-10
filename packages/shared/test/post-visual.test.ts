import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  coloursProblem,
  DEFAULT_POST_COLOURS,
  coloursFor,
  isPostBackground,
  isPostLayout,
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
