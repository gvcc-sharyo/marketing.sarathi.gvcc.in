import { describe, expect, it } from 'vitest'
import { postCopyText, postLinkOf, postingSteps } from '../src/screens/post-ready'

describe('the text to paste', () => {
  it('is the caption, then the call to action, then the hashtags', () => {
    expect(
      postCopyText({
        caption: 'Open since 2019.\nCoated with care.',
        call_to_action: 'Book a fitting',
        hashtags: ['#ceramic', 'detailing'],
      }),
    ).toBe('Open since 2019.\nCoated with care.\n\nBook a fitting\n\n#ceramic #detailing')
  })

  it('does not say the call to action twice when the caption already holds it', () => {
    expect(
      postCopyText({
        caption: 'Come in today. Book a fitting!',
        call_to_action: 'book a fitting',
        hashtags: [],
      }),
    ).toBe('Come in today. Book a fitting!')
  })

  it('leaves out what is not there', () => {
    expect(postCopyText({ caption: 'Just words.' })).toBe('Just words.')
    expect(postCopyText({ hashtags: ['#a'] })).toBe('#a')
    expect(postCopyText({})).toBe('')
  })

  it('does not double a hash sign and drops empty tags', () => {
    expect(postCopyText({ caption: 'x', hashtags: ['##a', ' ', '#b '] })).toBe('x\n\n#a #b')
  })
})

describe('the link of a post', () => {
  it('is the first link the post carries', () => {
    expect(
      postLinkOf({
        links: [{ url: 'https://aztek.example/book', role: 'cta' }],
        caption: 'See https://other.example',
      }),
    ).toBe('https://aztek.example/book')
  })

  it('is the one web address in the caption or the call to action, without its closing mark', () => {
    expect(postLinkOf({ caption: 'Read more at https://aztek.example/care.' })).toBe(
      'https://aztek.example/care',
    )
    expect(postLinkOf({ caption: 'Hello', call_to_action: 'Book at www.aztek.example/book' })).toBe(
      'https://www.aztek.example/book',
    )
  })

  it('is nothing when there is none or when two different ones are there', () => {
    expect(postLinkOf({ caption: 'No link here.' })).toBeNull()
    expect(postLinkOf({ caption: 'https://a.example and https://b.example' })).toBeNull()
    expect(postLinkOf({ caption: 'https://a.example', call_to_action: 'https://a.example' })).toBe(
      'https://a.example',
    )
    expect(postLinkOf({ links: [{ url: 'javascript:alert(1)', role: 'x' }] })).toBeNull()
  })
})

describe('the steps', () => {
  it('name the channel and the three things to do', () => {
    const steps = postingSteps('instagram')
    expect(steps).toHaveLength(3)
    expect(steps[0]).toContain('Instagram')
    expect(steps[1]).toMatch(/picture/i)
    expect(steps[2]).toMatch(/caption/i)
  })

  it('say to upload the video when the post is a video', () => {
    expect(postingSteps('instagram', true)[1]).toMatch(/video/i)
    expect(postingSteps('instagram', true)[1]).not.toMatch(/picture/i)
  })

  it('says a plain thing for a channel it does not know', () => {
    expect(postingSteps('mastodon')[0]).toContain('Mastodon')
    expect(postingSteps('')[0]).toContain('the channel')
  })
})
