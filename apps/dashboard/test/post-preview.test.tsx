// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PostPreview } from '../src/screens/PostPreview'

const post = {
  caption: 'Protect your paint for years.',
  hashtags: ['#coating', '#care'],
  call_to_action: 'Book a slot today',
  title: 'instagram post: Paint, protected',
}
const ADDRESS = '/api/v1/brands/b1/content/i1/versions/v1/picture'

describe('the post preview', () => {
  it('shows the picture only as an image fetched by address, and the words around it', () => {
    const html = renderToStaticMarkup(<PostPreview post={post} src={ADDRESS} brandName="Aztek" />)
    expect(html).toContain('<img')
    expect(html).toContain(`src="${ADDRESS}"`)
    expect(html).not.toContain('data:image')
    expect(html).toContain('Protect your paint for years.')
    expect(html).toContain('#coating')
    expect(html).toContain('Book a slot today')
    expect(html).toMatch(/Picture made by code in the standard colours: no AI image/)
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('<text')
  })

  it('says when the photo was made with AI, and never calls it the brand own photo', () => {
    const html = renderToStaticMarkup(
      <PostPreview post={post} src={ADDRESS} photo={{ subject: null, ai: true }} />,
    )
    expect(html).toContain('A photo made with AI, marked AI-generated. The words are added by code.')
    expect(html).not.toContain('no AI image')
    expect(html).not.toContain('Your own photo')
  })

  it('renders no script element, however the words read', () => {
    const html = renderToStaticMarkup(
      <PostPreview
        post={{ ...post, caption: '<script>alert(1)</script>' }}
        src={ADDRESS}
        brandName="Aztek"
      />,
    )
    expect(html).not.toMatch(/<script/i)
    const host = document.createElement('div')
    host.innerHTML = html
    expect(host.querySelector('script')).toBeNull()
    expect(host.querySelectorAll('img')).toHaveLength(1)
  })

  it('shows a plain note and no image when there is no picture', () => {
    const html = renderToStaticMarkup(<PostPreview post={post} src={null} brandName="Aztek" />)
    expect(html).not.toContain('<img')
    expect(html).toContain('No picture')
  })

  it('does not put the caption into markup', () => {
    const html = renderToStaticMarkup(
      <PostPreview post={{ ...post, caption: '<script>x</script>' }} src={null} brandName="Aztek" />,
    )
    expect(html).not.toMatch(/<script/i)
    expect(html).toContain('&lt;script&gt;')
  })
})
