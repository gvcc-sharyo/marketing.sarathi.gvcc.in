import { describe, expect, it } from 'vitest'
import { contrastRatio, coloursProblem, DEFAULT_POST_COLOURS, renderPostSvg } from '../src/index.ts'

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
  it('puts the photo on top as one image and still parses', () => {
    const svg = renderPostSvg({ ...base, photo: { mediaType: 'image/png', base64: PNG } })
    expect(svg.match(/<image /g)).toHaveLength(1)
    expect(svg).toContain(`href="data:image/png;base64,${PNG}"`)
    expect(svg).toContain('preserveAspectRatio="xMidYMid slice"')
    expect(wellFormed(svg)).toBe(true)
    expect(svg).toMatch(/^<svg [^>]*width="1080" height="1080"/)
  })
  it('ignores a photo over 400,000 characters, or one that is not base64', () => {
    const plain = renderPostSvg(base)
    expect(renderPostSvg({ ...base, photo: { mediaType: 'image/png', base64: 'A'.repeat(400_001) } })).toBe(
      plain,
    )
    expect(renderPostSvg({ ...base, photo: { mediaType: 'image/png', base64: 'AA"onload="x' } })).toBe(plain)
    const atLimit = renderPostSvg({ ...base, photo: { mediaType: 'image/png', base64: 'A'.repeat(400_000) } })
    expect(atLimit).toContain('<image')
  })
  it('keeps the text escaped in both templates', () => {
    for (const photo of [null, { mediaType: 'image/jpeg' as const, base64: PNG }]) {
      const svg = renderPostSvg({ ...base, photo })
      expect(svg).not.toContain('<script')
      expect(svg).toContain('&lt;script&gt;')
      expect(wellFormed(svg)).toBe(true)
    }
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
