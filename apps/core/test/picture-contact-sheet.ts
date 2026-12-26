import { writeFileSync } from 'node:fs'
import sharp, { type OverlayOptions } from 'sharp'
import { DESIGN_TEMPLATES, designPicture, type DesignInput } from '@mkt/shared'
import { MADE_POST_CTA } from '../src/estimates/prices.ts'
import { renderPostMedia } from '../src/publishing/media.ts'

// A contact sheet of every designed layout with sample words, for looking at the picture maker's work.
// Run it on the development server: node apps/core/test/picture-contact-sheet.ts /tmp/sheet.png

export const SAMPLES: readonly (Omit<DesignInput, 'template' | 'cta'> & { label: string })[] = [
  {
    label: 'short, offer, square',
    headline: 'Flat 20% off this Diwali',
    caption: 'Book a ceramic coating before 15 November and save. Limited slots every week.',
    brandName: '11oils',
    colours: { background: '#14213d', text: '#ffffff', accent: '#fca311' },
  },
  {
    label: 'long, portrait',
    headline: 'Five years of warranty on every coating we apply, whatever car you bring us',
    caption: 'Our team protects your paint with a coating that lasts. Ask us how it works and what it costs.',
    brandName: 'Aztek Car Care and Detailing Studio',
    colours: { background: '#0b6e4f', text: '#ffffff', accent: '#f4d35e' },
    aspect: 'portrait',
  },
  {
    label: 'hindi, portrait',
    headline: 'दिवाली पर सभी सेवाओं पर विशेष छूट',
    caption: 'हमारी टीम आपकी कार की पूरी देखभाल करती है। आज ही संपर्क करें।',
    brandName: 'चमक कार केयर',
    colours: { background: '#7b2cbf', text: '#ffffff', accent: '#ffd60a' },
    aspect: 'portrait',
  },
  {
    label: 'one long word',
    headline: 'Supercalifragilisticexpialidocious_protection_for_your_vehicle',
    caption: 'No caption here',
    brandName: 'Sample Co',
    colours: { background: '#e63946', text: '#ffffff', accent: '#1d3557' },
  },
  {
    label: 'very short',
    headline: 'Hello',
    caption: '',
    brandName: 'A',
    colours: { background: '#f1faee', text: '#111111', accent: '#e76f51' },
  },
]

export async function renderContactSheet(outPath: string): Promise<void> {
  const cellW = 360
  const cellH = 460
  const tiles: OverlayOptions[] = []
  for (const [row, sample] of SAMPLES.entries())
    for (const [col, template] of DESIGN_TEMPLATES.entries()) {
      const { label: _label, ...input } = sample
      void _label
      const made = designPicture({ ...input, cta: MADE_POST_CTA, template })
      const png = await renderPostMedia(made.svg)
      const scale = (cellW - 10) / png.width
      const tile = await sharp(png.bytes)
        .resize({ width: cellW - 10 })
        .png()
        .toBuffer()
      tiles.push({
        input: tile,
        left: col * cellW + 5,
        top: row * cellH + 5,
      })
      void scale
    }
  const sheet = await sharp({
    create: {
      width: cellW * DESIGN_TEMPLATES.length,
      height: cellH * SAMPLES.length,
      channels: 3,
      background: '#cccccc',
    },
  })
    .composite(tiles)
    .png()
    .toBuffer()
  writeFileSync(outPath, sheet)
}

if (process.argv[1]?.endsWith('picture-contact-sheet.ts') && process.argv[2] !== undefined) {
  await renderContactSheet(process.argv[2])
  console.log('wrote', process.argv[2])
}
