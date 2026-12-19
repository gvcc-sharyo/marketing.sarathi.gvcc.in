// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddCustomer, slugOf } from '../src/screens/AddCustomer'
import { Dom, T, brandId, sessionAs } from './dom-support'

const failure = (status: number, code: string) => ({
  status,
  body: { error: { code, message: 'x' } },
})

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: () => {} }),
  usePathname: () => '/brands/new',
}))

const dom = new Dom()
beforeEach(() => {
  push.mockClear()
  dom.start()
})
afterEach(() => dom.stop())

const created = { id: brandId, name: 'Greenleaf Foods', slug: 'greenleaf-foods', selfServe: true }
const invited = { id: 'c0000000-0000-4000-8000-000000000001', expiresAt: T }

async function fill(name = 'Greenleaf Foods', email = 'owner@greenleaf.test') {
  dom.type('add-name', name)
  dom.type('add-email', email)
  await dom.click('SEO')
  await dom.click('LinkedIn campaigns')
}

describe('slugOf', () => {
  it('makes a short address name from a business name', () => {
    expect(slugOf('Greenleaf Foods')).toBe('greenleaf-foods')
    expect(slugOf('  Müller & Söhne, Ltd. ')).toBe('m-ller-s-hne-ltd')
    expect(slugOf('AB')).toBe('ab')
  })
})

describe('add a customer business', () => {
  it('creates the business, gives it the chosen services as working, then invites the first customer as its admin', async () => {
    await dom.mount(<AddCustomer />, sessionAs('owner'))
    await fill()
    dom.replies.push(
      { status: 201, body: created },
      { status: 200, body: { ok: true } },
      { status: 200, body: invited },
    )
    await dom.submit('Add the business')
    const [post, put, invite] = dom.calls
    expect(post).toMatchObject({ method: 'POST', url: expect.stringContaining('/brands') })
    expect(post!.body).toEqual({ name: 'Greenleaf Foods', slug: 'greenleaf-foods' })
    expect(put).toMatchObject({ method: 'PUT', url: expect.stringContaining(`/brands/${brandId}/services`) })
    const services = (put!.body as { services: Array<{ key: string; state: string }> }).services
    expect(services.map((s) => [s.key, s.state])).toEqual([
      ['seo', 'working'],
      ['linkedin', 'working'],
    ])
    expect(invite).toMatchObject({
      method: 'POST',
      url: expect.stringContaining(`/brands/${brandId}/users/invites`),
    })
    expect(invite!.body).toEqual({ email: 'owner@greenleaf.test', role: 'brand_admin' })
    expect(dom.text()).toContain('Invite sent to owner@greenleaf.test')
  })

  it('sends the monthly fee in millionths when one is typed', async () => {
    await dom.mount(<AddCustomer />, sessionAs('owner'))
    await fill()
    dom.type('fee-seo', '6000')
    dom.replies.push(
      { status: 201, body: created },
      { status: 200, body: { ok: true } },
      { status: 200, body: invited },
    )
    await dom.submit('Add the business')
    const services = (
      dom.calls[1]!.body as { services: Array<{ key: string; monthlyFeeInrMicros?: string }> }
    ).services
    expect(services.find((s) => s.key === 'seo')?.monthlyFeeInrMicros).toBe('6000000000')
    expect(services.find((s) => s.key === 'linkedin')?.monthlyFeeInrMicros).toBeUndefined()
  })

  it('says the address name is taken and creates nothing else', async () => {
    await dom.mount(<AddCustomer />, sessionAs('owner'))
    await fill()
    dom.replies.push(failure(409, 'slug_taken'))
    await dom.submit('Add the business')
    expect(dom.text()).toContain('A business with that address name already exists.')
    expect(dom.calls).toHaveLength(1)
  })

  it('after a failed invite, keeps the business and retries only the invite', async () => {
    await dom.mount(<AddCustomer />, sessionAs('owner'))
    await fill()
    dom.replies.push(
      { status: 201, body: created },
      { status: 200, body: { ok: true } },
      failure(502, 'mail_not_sent'),
    )
    await dom.submit('Add the business')
    expect(dom.text()).toContain('The business was added')
    expect(dom.text()).toContain('could not be sent')
    dom.replies.push({ status: 200, body: invited })
    await dom.submit('Add the business')
    expect(dom.calls).toHaveLength(4)
    expect(dom.calls[3]).toMatchObject({ method: 'POST', url: expect.stringContaining('/users/invites') })
    expect(dom.text()).toContain('Invite sent')
  })

  it('needs a name, a valid email and at least one service before anything is sent', async () => {
    await dom.mount(<AddCustomer />, sessionAs('owner'))
    await dom.submit('Add the business')
    expect(dom.text()).toContain('Enter the business name.')
    expect(dom.calls).toHaveLength(0)
    dom.type('add-name', 'Greenleaf')
    dom.type('add-email', 'not-an-email')
    await dom.submit('Add the business')
    expect(dom.text()).toContain('Enter an email address, such as name@example.com.')
    dom.type('add-email', 'a@b.test')
    await dom.submit('Add the business')
    expect(dom.text()).toContain('Choose at least one service.')
    expect(dom.calls).toHaveLength(0)
  })

  it('is for the platform owner only', async () => {
    await dom.mount(<AddCustomer />, sessionAs('brand_admin'))
    expect(dom.text()).toContain('Only the platform owner can add a business.')
  })
})
