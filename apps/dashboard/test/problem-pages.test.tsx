// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import PageError from '../src/app/error'
import GlobalError from '../src/app/global-error'
import NotFound from '../src/app/not-found'
import { Dom, sessionAs } from './dom-support'

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const secret = Object.assign(new Error('relation "app.brand" does not exist at db-host:5432'), {
  digest: 'd1g3st',
})

describe('the pages shown when something is missing or broken', () => {
  it('says plainly that a page is not here, with a way home', () => {
    const html = renderToStaticMarkup(<NotFound />)
    expect(html).toContain('This page is not here')
    expect(html).toContain('href="/"')
    expect(html).not.toContain('404')
  })

  it('offers Try again and the home page after an error, and never shows the error', async () => {
    const retry = vi.fn()
    await dom.mount(<PageError error={secret} retry={retry} />, sessionAs('viewer'))
    expect(dom.text()).toContain('Something went wrong')
    expect(dom.text()).not.toContain('relation')
    expect(dom.text()).not.toContain('d1g3st')
    expect(dom.host.querySelector('a[href="/"]')).not.toBeNull()
    await dom.click('Try again')
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('brings its own document when the frame itself failed, and shows no detail either', () => {
    const html = renderToStaticMarkup(<GlobalError error={secret} retry={() => {}} />)
    expect(html).toMatch(/^<html lang="en">/)
    expect(html).toContain('<title>Something went wrong</title>')
    expect(html).toContain('<body>')
    expect(html).toContain('Something went wrong')
    expect(html).toContain('href="/"')
    expect(html).not.toContain('relation')
    expect(html).not.toContain('d1g3st')
  })
})
