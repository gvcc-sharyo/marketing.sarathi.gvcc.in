import { describe, expect, it } from 'vitest'
import { prepareVersion } from '../src/index.ts'

const BRAND = '00000000-0000-4000-8000-00000000000a'
const ITEM = '00000000-0000-4000-8000-0000000000c1'

const post = (caption: string) => ({
  schema: 'content-version/1',
  brand_id: BRAND,
  content_item_id: ITEM,
  kind: 'social_post',
  language: 'en',
  title: 'Instagram post: Fitted with care',
  body: [{ type: 'paragraph', text: 'Body.' }],
  caption,
})

// Ruling (M13 Task 7): the copywriter is told to write short paragraphs, so a caption may hold line breaks.
// The title stays a single line; the caption does not.
describe('a caption of several paragraphs', () => {
  it('is kept with its line breaks', () => {
    const made = prepareVersion(post('First line.\n\nSecond paragraph.\r\nBook a fitting.'))
    expect(JSON.parse(made.canonical).caption).toBe('First line.\n\nSecond paragraph.\nBook a fitting.')
  })

  it('is trimmed and never empty, as a single line was', () => {
    expect(JSON.parse(prepareVersion(post('  One line. \n')).canonical).caption).toBe('One line.')
    expect(() => prepareVersion(post(' \n '))).toThrow(/caption/)
  })

  it('still hashes the same as before when it is one line', () => {
    expect(prepareVersion(post('One line.')).hash).toBe(prepareVersion(post(' One line. ')).hash)
  })
})
