import { describe, expect, it } from 'vitest'
import {
  DESIGN_TEMPLATES,
  contrastRatio,
  designPicture,
  designTemplateOf,
  ensureContrast,
  fitWords,
  iconFor,
  paletteOf,
  readableOn,
  renderDesignedSvg,
  supportingLine,
  textWidth,
  type DesignInput,
} from '../src/index.ts'

const CTA = 'Message us to know more'
const base = (over: Partial<DesignInput> = {}): DesignInput => ({
  headline: 'Flat 20% off this Diwali',
  caption: 'Book a ceramic coating before 15 November and save. Limited slots.',
  brandName: 'Aztek',
  colours: { background: '#14213d', text: '#ffffff', accent: '#fca311' },
  cta: CTA,
  ...over,
})

const COLOURS = [
  '#14213d',
  '#0b6e4f',
  '#e63946',
  '#f1faee',
  '#ffffff',
  '#000000',
  '#fca311',
  '#7b2cbf',
  '#808080',
  '#ffd60a',
]

describe('designed picture', () => {
  it('draws the same post the same way every time', () => {
    expect(renderDesignedSvg(base())).toBe(renderDesignedSvg(base()))
  })

  it('chooses the layout from the headline, and all six layouts get used', () => {
    expect(designTemplateOf('Flat 20% off')).toBe(designTemplateOf('  flat 20%   OFF '))
    const seen = new Set<string>()
    for (let i = 0; i < 120; i++) seen.add(designTemplateOf(`Post number ${i}`))
    expect(seen.size).toBe(DESIGN_TEMPLATES.length)
    expect(DESIGN_TEMPLATES.length).toBeGreaterThanOrEqual(5)
  })

  it('looks different for different layouts and always shows the fixed call to action and the name', () => {
    const svgs = new Set(DESIGN_TEMPLATES.map((template) => renderDesignedSvg(base({ template }))))
    expect(svgs.size).toBe(DESIGN_TEMPLATES.length)
    for (const svg of svgs) {
      expect(svg).toContain(CTA)
      expect(svg).toContain('Aztek')
      expect(svg).toContain('viewBox="0 0 1080 1080"')
    }
    expect(designPicture(base({ aspect: 'portrait' })).height).toBe(1350)
  })

  it('keeps every text readable (WCAG 4.5) in every layout, on many brand colours', () => {
    for (const bg of COLOURS)
      for (const accent of COLOURS)
        for (const template of DESIGN_TEMPLATES) {
          const made = designPicture(base({ template, colours: { background: bg, text: '#ffffff', accent } }))
          for (const pair of made.pairs) {
            const need = pair.what === 'icon' || pair.what === 'name mark' ? 3 : 4.5
            expect(
              contrastRatio(pair.fg, pair.bg),
              `${template} ${pair.what} ${bg} ${accent}`,
            ).toBeGreaterThanOrEqual(need)
          }
        }
  })

  it('has contrast helpers that hold', () => {
    for (const bg of COLOURS) {
      expect(contrastRatio(readableOn([bg]), bg)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(ensureContrast('#777777', bg, 4.5), bg)).toBeGreaterThanOrEqual(4.5)
      const p = paletteOf({ background: bg, text: '#fff', accent: '#fca311' })
      expect(contrastRatio(p.onPrimary, p.primary)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(p.onPale, p.pale)).toBeGreaterThanOrEqual(7)
    }
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0)
  })

  it('fits any headline without overflow: long, very long words, short, Hindi', () => {
    const heads = [
      'Hi',
      'Five years of warranty on every coating we apply, whatever car you bring us, whenever you like',
      'Supercalifragilisticexpialidocious_protection_for_your_vehicle_that_never_ends_ever_and_ever',
      'दिवाली पर सभी सेवाओं पर विशेष छूट',
      'x '.repeat(150),
    ]
    for (const headline of heads)
      for (const template of DESIGN_TEMPLATES)
        for (const aspect of ['square', 'portrait'] as const) {
          const made = designPicture(base({ headline, template, aspect }))
          for (const m of made.svg.matchAll(
            /<text x="([\d.]+)"[^>]*font-size="(\d+)"([^>]*)>([^<]*)<\/text>/g,
          )) {
            const x = Number(m[1])
            const size = Number(m[2])
            const bold = (m[3] ?? '').includes('font-weight="700"')
            const anchor = (m[3] ?? '').includes('text-anchor="middle"')
              ? 'middle'
              : (m[3] ?? '').includes('text-anchor="end"')
                ? 'end'
                : 'start'
            const w = textWidth((m[4] ?? '').replace(/&amp;|&lt;|&gt;|&quot;|&apos;/g, 'x'), size, bold)
            const [left, right] =
              anchor === 'middle' ? [x - w / 2, x + w / 2] : anchor === 'end' ? [x - w, x] : [x, x + w]
            expect(left, `${template} ${headline.slice(0, 10)}`).toBeGreaterThanOrEqual(30)
            expect(right, `${template} ${headline.slice(0, 10)}`).toBeLessThanOrEqual(1050)
          }
          const ys = [...made.svg.matchAll(/<text [^>]*y="([\d.]+)"/g)].map((m) => Number(m[1]))
          for (const y of ys) expect(y).toBeLessThanOrEqual(made.height - 20)
        }
  })

  it('escapes the words and drops what the fonts cannot draw', () => {
    const svg = renderDesignedSvg(base({ headline: 'Tom & <b>Jerry</b> 🎉 "quotes"', brandName: '<script>' }))
    expect(svg).not.toContain('<script>')
    expect(svg).not.toContain('<b>')
    expect(svg).not.toContain('🎉')
    expect(svg).toContain('&amp;')
  })

  it('fits text by shrinking before cutting, and cuts with an ellipsis only at the smallest size', () => {
    const roomy = fitWords('Short words', {
      width: 900,
      height: 400,
      max: 100,
      min: 40,
      bold: true,
      maxLines: 4,
    })
    expect(roomy.size).toBeGreaterThan(80)
    const tight = fitWords('word '.repeat(80), {
      width: 400,
      height: 120,
      max: 60,
      min: 30,
      bold: true,
      maxLines: 2,
    })
    expect(tight.size).toBe(30)
    expect(tight.lines.length).toBeLessThanOrEqual(2)
    expect(tight.lines.join('')).toContain('…')
  })

  it('picks the supporting line and the icon from the words', () => {
    expect(supportingLine('Save big today! Hashtags #sale. Another sentence.')).toBe('Save big today!')
    expect(supportingLine('')).toBe('')
    expect(supportingLine(`${'word '.repeat(60)}end.`, 60).length).toBeLessThanOrEqual(61)
    expect(supportingLine('See https://x.example/a now #deal')).toBe('See now')
    expect(iconFor('Five year warranty')).toBe('shield')
    expect(iconFor('Open 24 hours')).toBe('clock')
    expect(iconFor('Big discount')).toBe('tag')
    expect(iconFor('Our best quality')).toBe('star')
    expect(iconFor('Made with love and care')).toBe('heart')
    expect(iconFor('Natural ingredients')).toBe('leaf')
    expect(iconFor('Fast and quick')).toBe('bolt')
    expect(iconFor('Hello there')).toBe('sparkle')
  })
})
