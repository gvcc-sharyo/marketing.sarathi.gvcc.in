// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PostPreview, svgDataUrl } from '../src/screens/PostPreview'

const post = {
  caption: 'Protect your paint for years.',
  hashtags: ['#coating', '#care'],
  call_to_action: 'Book a slot today',
  title: 'instagram post: Paint, protected',
}

describe('the post preview', () => {
  it('shows the picture only as an image with a data address, and the words around it', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Hi #1 "q"</text></svg>'
    const html = renderToStaticMarkup(<PostPreview post={post} svg={svg} brandName="Aztek" />)
    expect(html).toContain('<img')
    expect(html).toContain('src="data:image/svg+xml;utf8,')
    expect(html).toContain('Protect your paint for years.')
    expect(html).toContain('#coating')
    expect(html).toContain('Book a slot today')
    expect(html).toMatch(
      /The picture is built from the post(&#x27;|')s own words and the brand(&#x27;|')s colours: no AI image\./,
    )
    // The svg's own markup is never part of the page.
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('<text')
  })

  it('encodes the svg so it cannot break out of the address', () => {
    const url = svgDataUrl('<svg><text>#a "b" <c></text></svg>')
    expect(url.startsWith('data:image/svg+xml;utf8,')).toBe(true)
    expect(url).not.toMatch(/[<>"# ]/)
    expect(decodeURIComponent(url.slice('data:image/svg+xml;utf8,'.length))).toBe(
      '<svg><text>#a "b" <c></text></svg>',
    )
  })

  it('renders no script element, however the headline reads', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><text>"><script>alert(2)</script></text></svg>'
    const html = renderToStaticMarkup(<PostPreview post={post} svg={svg} brandName="Aztek" />)
    expect(html).not.toMatch(/<script/i)
    const host = document.createElement('div')
    host.innerHTML = html
    expect(host.querySelector('script')).toBeNull()
    expect(host.querySelectorAll('img')).toHaveLength(1)
  })

  it('shows a plain note and no image when there is no picture', () => {
    const html = renderToStaticMarkup(<PostPreview post={post} svg={null} brandName="Aztek" />)
    expect(html).not.toContain('<img')
    expect(html).toContain('No picture')
  })

  it('does not put the caption into markup', () => {
    const html = renderToStaticMarkup(
      <PostPreview post={{ ...post, caption: '<script>x</script>' }} svg={null} brandName="Aztek" />,
    )
    expect(html).not.toMatch(/<script/i)
    expect(html).toContain('&lt;script&gt;')
  })
})
