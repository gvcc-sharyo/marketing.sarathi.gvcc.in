import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { BrandSettingsView } from '../src/screens/BrandSettings'

const brandId = '6c77c301-7cb4-4c81-8551-1a0fbe6dce41'

describe('brand settings', () => {
  it('shows name, status and shadow mode, and links to every other settings screen', () => {
    const html = renderToStaticMarkup(
      <BrandSettingsView
        brandId={brandId}
        brand={{
          id: brandId,
          name: 'Aztek Global',
          slug: 'aztek',
          status: 'active',
          shadowMode: true,
          kind: 'customer',
          selfServe: false,
          role: 'platform_owner',
        }}
      />,
    )
    expect(html).toContain('Aztek Global')
    expect(html).toContain('Active')
    expect(html).toContain('Everything is made and approved as usual, and nothing is sent.')
    for (const area of ['users', 'safety', 'approvals', 'audit']) {
      expect(html).toContain(`href="/b/${brandId}/settings/${area}"`)
    }
    expect(html).not.toMatch(/\sstyle=/)
  })

  it('gives the platform owner a Brands entry that leads to the list of every business, and nobody else', () => {
    const brand = {
      id: brandId,
      name: 'Aztek Global',
      slug: 'aztek',
      status: 'active',
      shadowMode: false,
      kind: 'customer' as const,
      selfServe: false,
      role: 'platform_owner',
    }
    const owner = renderToStaticMarkup(<BrandSettingsView brandId={brandId} brand={brand} owner />)
    expect(owner).toContain('href="/brands"')
    expect(owner).toContain('hand over to another person')
    expect(renderToStaticMarkup(<BrandSettingsView brandId={brandId} brand={brand} />)).not.toContain(
      'href="/brands"',
    )
  })

  it('colours the status tag by the status', () => {
    const tag = (status: string) =>
      /<span class="tag (\w+)">/.exec(
        renderToStaticMarkup(
          <BrandSettingsView
            brandId={brandId}
            brand={{
              id: brandId,
              name: 'A',
              slug: 'a',
              status,
              shadowMode: false,
              kind: 'customer',
              selfServe: false,
              role: 'brand_admin',
            }}
          />,
        ),
      )?.[1]
    expect(tag('active')).toBe('ok')
    expect(tag('onboarding')).toBe('info')
    expect(tag('paused')).toBe('warn')
    expect(tag('offboarding')).toBe('warn')
    expect(tag('closed')).toBe('danger')
    expect(tag('something_new')).toBe('plain')
  })
})
