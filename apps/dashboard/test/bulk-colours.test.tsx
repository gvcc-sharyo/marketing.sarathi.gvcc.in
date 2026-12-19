// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApprovalSettingsScreen } from '../src/screens/ApprovalSettings'
import { BrandSettingsScreen } from '../src/screens/BrandSettings'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => `/b/${brandId}/settings`,
}))

const base = `/api/v1/brands/${brandId}`
const settings = {
  firstReminderAfterMinutes: 1440,
  reminderGapMinutes: 720,
  reminderCount: 3,
  bulkKinds: ['social_post'],
}
const brand = {
  id: brandId,
  name: 'Aztek',
  slug: 'aztek',
  status: 'active',
  shadowMode: false,
  kind: 'customer',
  selfServe: false,
  role: 'owner',
}
const refusal = (status: number, code: string, message: string) => ({
  status,
  body: { error: { code, message } },
})

describe('the approval settings screen, driven: approve several at once', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  it('sends the ticked kinds with the other settings, and shows what the platform stored', async () => {
    dom.replies.push({ status: 200, body: settings })
    await dom.mount(<ApprovalSettingsScreen brandId={brandId} />, sessionAs('owner'))
    expect(dom.field('bulk-social_post')).toMatchObject({ checked: true })
    expect(dom.field('bulk-article')).toMatchObject({ checked: false })
    dom.replies.push({ status: 200, body: { ...settings, bulkKinds: ['social_post', 'article'] } })
    dom.field('bulk-article')!.click()
    await dom.settle()
    await dom.submit('Save changes')
    expect(dom.writes()).toEqual([
      {
        url: `${base}/approval-settings`,
        method: 'PATCH',
        body: { ...settings, bulkKinds: ['social_post', 'article'] },
      },
    ])
    expect(dom.field('bulk-article')).toMatchObject({ checked: true })
  })

  it('can switch every kind off', async () => {
    dom.replies.push({ status: 200, body: settings })
    await dom.mount(<ApprovalSettingsScreen brandId={brandId} />, sessionAs('brand_admin'))
    dom.replies.push({ status: 200, body: { ...settings, bulkKinds: [] } })
    dom.field('bulk-social_post')!.click()
    await dom.settle()
    await dom.submit('Save changes')
    expect((dom.writes()[0]!.body as { bulkKinds: string[] }).bulkKinds).toEqual([])
  })
})

describe('the brand settings screen, driven: colours for post pictures', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  const open = async (colours: unknown, role: 'owner' | 'brand_admin' | 'approver' = 'owner') => {
    dom.replies.push({ status: 200, body: brand }, { status: 200, body: { colours } })
    await dom.mount(<BrandSettingsScreen brandId={brandId} />, sessionAs(role))
  }

  it('shows the standard colours when none are set, with a preview picture', async () => {
    await open(null)
    expect(dom.text()).toContain('Colours for post pictures')
    expect(dom.text()).toContain('The standard colours are in use.')
    expect(dom.field('colour-background')).toMatchObject({ value: '#14213d' })
    expect(dom.field('colour-text')).toMatchObject({ value: '#ffffff' })
    expect(dom.field('colour-accent')).toMatchObject({ value: '#fca311' })
    expect(dom.host.querySelector('svg[role="img"]')).not.toBeNull()
    expect(dom.calls.map((c) => c.url)).toContain(`${base}/post-colours`)
  })

  it('changes the preview as the colours are typed', async () => {
    await open(null)
    dom.type('colour-background', '#ffeedd')
    const rect = dom.host.querySelector('svg[role="img"] rect')!
    expect(rect.getAttribute('fill')).toBe('#ffeedd')
  })

  it('saves the three colours and says new posts will use them', async () => {
    await open({ background: '#000000', text: '#ffffff', accent: '#ff0000' })
    expect(dom.text()).toContain('Your own colours are in use.')
    const set = { background: '#101820', text: '#f2f2f2', accent: '#ffb000' }
    dom.replies.push({ status: 200, body: { colours: set } })
    dom.type('colour-background', set.background)
    dom.type('colour-text', set.text)
    dom.type('colour-accent', set.accent)
    await dom.submit('Save colours')
    expect(dom.writes()).toEqual([{ url: `${base}/post-colours`, method: 'PUT', body: { colours: set } }])
    expect(dom.text()).toContain('Saved. New posts use these colours.')
  })

  it('shows the platform’s plain sentence when the text would be hard to read', async () => {
    await open(null)
    const sentence =
      'The text would be hard to read on that background. Choose a lighter text on a dark background, or the other way round.'
    dom.replies.push(refusal(400, 'colours_refused', sentence))
    dom.type('colour-background', '#eeeeee')
    dom.type('colour-text', '#ffffff')
    await dom.submit('Save colours')
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(sentence)
  })

  it('goes back to the standard colours with one button', async () => {
    await open({ background: '#000000', text: '#ffffff', accent: '#ff0000' })
    dom.replies.push({ status: 200, body: { colours: null } })
    await dom.click('Use the standard colours')
    expect(dom.writes()).toEqual([{ url: `${base}/post-colours`, method: 'PUT', body: { colours: null } }])
    expect(dom.field('colour-background')).toMatchObject({ value: '#14213d' })
    expect(dom.text()).toContain('The standard colours are in use.')
  })

  it('is not offered to a person who may not open the brand settings', async () => {
    dom.replies.push({ status: 200, body: brand })
    await dom.mount(<BrandSettingsScreen brandId={brandId} />, sessionAs('approver'))
    expect(dom.text()).not.toContain('Colours for post pictures')
    expect(dom.calls).toHaveLength(0)
  })
})
