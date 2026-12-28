// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import FreeCheck from '../src/app/(public)/free-check/page'

describe('the free website check page', () => {
  // The live check is not open yet: the sample stays, with no box to type a site into.
  const html = renderToStaticMarkup(<FreeCheck />)
  const page = new DOMParser().parseFromString(html, 'text/html')

  it('keeps the sample banner and offers no fake way to check a site', () => {
    expect(page.body.textContent).toContain('The live check opens soon.')
    expect(page.querySelectorAll('input, form')).toHaveLength(0)
  })

  it('says the greyed button comes with your own report, not as a download of the sample', () => {
    const buttons = [...page.querySelectorAll('button')]
    expect(buttons.map((b) => b.textContent)).toEqual(['Available with your own report'])
    expect(buttons[0]?.hasAttribute('disabled')).toBe(true)
    expect(page.body.textContent).not.toContain('Download PDF')
  })
})
