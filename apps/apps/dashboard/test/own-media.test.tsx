// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OwnMedia } from '../src/screens/OwnMedia'
import { PostPreview } from '../src/screens/PostPreview'
import { OWN_APPROVED, ownMediaNotice } from '../src/screens/posting-words'

const post = {
  caption: 'Open since 2019.',
  hashtags: ['#care'],
  call_to_action: 'Book a slot',
  title: 'instagram post: Bay',
}
const VIDEO = '/api/v1/brands/b1/content/i1/versions/v2/post-video'

describe("a post with the owner's own video", () => {
  it('plays it from its address and says plainly that the platform did not look inside it', () => {
    const html = renderToStaticMarkup(<PostPreview post={post} src={null} video={VIDEO} />)
    expect(html).toContain('<video')
    expect(html).toContain(`src="${VIDEO}"`)
    expect(html).toContain('controls')
    expect(html).toContain('data-picture="video"')
    expect(html).toContain('Check the video yourself.')
    expect(html).not.toContain('No picture was made')
  })
})

describe('the own picture or video form', () => {
  const form = (approved: boolean) =>
    renderToStaticMarkup(<OwnMedia approved={approved} busy={false} onUse={() => {}} onCancel={() => {}} />)

  it('asks for the file and a sentence, and takes video and picture types', () => {
    const html = form(false)
    expect(html).toContain('type="file"')
    expect(html).toContain('video/mp4')
    expect(html).toContain('image/png')
    expect(html).toContain('Describe it in a sentence')
    expect(html).not.toContain(OWN_APPROVED)
  })

  it('says before anything happens that an approved post loses its approval', () => {
    expect(form(true)).toContain(OWN_APPROVED)
  })
})

describe('what the screen says afterwards', () => {
  it('says the version, that nothing is approved yet and that an earlier approval was taken back', () => {
    const said = ownMediaNotice({ number: 3, state: 'awaiting_approval', failed: [] }, 'video', true)
    expect(said).toContain('Your video is in place')
    expect(said).toContain('version 3')
    expect(said).toContain('taken back')
    expect(said).toContain('Nothing is approved yet')
  })

  it('gives the reasons when the checks failed', () => {
    const said = ownMediaNotice(
      { number: 2, state: 'check_failed', failed: ['A fact is old.'] },
      'picture',
      false,
    )
    expect(said).toContain('needs your decision')
    expect(said).toContain('A fact is old.')
  })
})
