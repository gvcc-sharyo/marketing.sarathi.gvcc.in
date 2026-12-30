// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContentScreen } from '../src/screens/Content'
import { fileProblem, needsShrink } from '../src/screens/content-library-words'
import { SideMenu, menuFor } from '../src/frame/SideMenu'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => `/b/${brandId}/content`,
}))

const path = `/api/v1/brands/${brandId}/content-files`
const limits = { pictureMaxBytes: 3_145_728, videoMaxBytes: 104_857_600, videosMax: 30 }
const SHA = 'a'.repeat(64)

const file = (over: Record<string, unknown> = {}) => ({
  id: 'b0000000-0000-4000-8000-000000000001',
  kind: 'picture',
  title: 'tomato-box.jpg',
  mime: 'image/jpeg',
  sizeBytes: 120_000,
  width: 900,
  height: 700,
  usedIn: 0,
  rightsConfirmed: true,
  addedAt: '2026-12-20T10:00:00.000Z',
  ...over,
})
const video = (over: Record<string, unknown> = {}) =>
  file({
    id: SHA,
    kind: 'video',
    title: 'farm-morning.mp4',
    mime: 'video/mp4',
    width: null,
    height: null,
    ...over,
  })
const library = (files: unknown[]) => ({ files, limits })
const refusal = (status: number, code: string, message: string) => ({
  status,
  body: { error: { code, message } },
})

describe('the Content library, driven', () => {
  const dom = new Dom()
  beforeEach(() => dom.start())
  afterEach(() => dom.stop())

  const open = async (body: unknown, role: 'owner' | 'brand_admin' | 'approver' | 'viewer' = 'owner') => {
    dom.replies.unshift({ status: 200, body })
    await dom.mount(<ContentScreen brandId={brandId} />, sessionAs(role))
  }
  const choose = (...files: File[]) => {
    const field = dom.host.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(field, 'files', { value: files, configurable: true })
    act(() => {
      field.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  const tick = () => act(() => dom.host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
  const jpeg = (size = 1000, name = 'tomato-box.jpg') =>
    new File([new Uint8Array(size)], name, { type: 'image/jpeg' })
  const mp4 = (size = 1000, name = 'farm-morning.mp4') =>
    new File([new Uint8Array(size)], name, { type: 'video/mp4' })

  it('offers Continue to the Starting screen only in the first-time setup walk', async () => {
    const next = () => dom.host.querySelector(`a[href="/b/${brandId}/order/starting"]`)
    window.history.pushState({}, '', `/b/${brandId}/content`)
    await open(library([]))
    expect(next()).toBeNull()
    dom.stop()
    dom.start()
    window.history.pushState({}, '', `/b/${brandId}/content?setup=1`)
    await open(library([]))
    expect(next()?.textContent).toBe('Continue')
    window.history.pushState({}, '', '/')
  })

  it('says what it is for, with the three tabs and the number of uploads', async () => {
    await open(library([file(), video()]))
    expect(dom.host.querySelector('h1')?.textContent).toBe('Content')
    expect(dom.text()).toContain('Your own pictures and videos, and what the AI tools have made for you.')
    const tabs = [...dom.host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)
    expect(tabs).toEqual(['Your uploads (2)', 'Made with AI (0)', 'Estimates (0)'])
    expect(dom.calls[0]).toMatchObject({ method: 'GET', url: path })
  })

  it('shows each file with its name, where it is used, the check, and a Video badge on videos', async () => {
    await open(
      library([
        file({ usedIn: 2 }),
        video({ usedIn: 0 }),
        file({ id: 'b0000000-0000-4000-8000-000000000002', title: 'one.jpg', usedIn: 1 }),
      ]),
    )
    const cards = [...dom.host.querySelectorAll('.cf-card')]
    expect(cards).toHaveLength(3)
    expect(cards[0]!.textContent).toContain('tomato-box.jpg')
    expect(cards[0]!.textContent).toContain('Used in 2 posts')
    expect(cards[0]!.textContent).toContain('Checked: passed')
    expect(cards[0]!.querySelector('.cf-badge')).toBeNull()
    expect(cards[0]!.querySelector('img')?.getAttribute('src')).toBe(`${path}/${file().id}/file`)
    expect(cards[1]!.textContent).toContain('Not used yet')
    expect(cards[1]!.querySelector('.cf-badge')?.textContent).toBe('Video')
    expect(cards[1]!.querySelector('video')).not.toBeNull()
    expect(cards[2]!.textContent).toContain('Used in 1 post')
    expect(cards[2]!.textContent).not.toContain('1 posts')
    expect(dom.text()).toContain('approves that exact file')
  })

  it('shows twelve files first and the rest on request', async () => {
    const many = Array.from({ length: 15 }, (_, i) =>
      file({ id: `b0000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, title: `file-${i}.jpg` }),
    )
    await open(library(many))
    expect(dom.host.querySelectorAll('.cf-card')).toHaveLength(12)
    expect(dom.text()).toContain('12 of 15 shown.')
    await dom.click('Show all 15')
    expect(dom.host.querySelectorAll('.cf-card')).toHaveLength(15)
    expect(dom.text()).not.toContain('shown.')
  })

  it('has a drop area with a Choose files button you can see, and the types and limits in words', async () => {
    await open(library([]))
    expect(dom.text()).toContain('Drop pictures and videos here, or choose files')
    expect(dom.text()).toContain('JPEG, PNG or WebP pictures and MP4, MOV or WebM videos, up to 100 MB each.')
    expect(dom.text()).toContain('A picture over 3 MB is made smaller when you add it.')
    expect(dom.button('Choose files')).toBeTruthy()
    expect(dom.text()).toContain('No files yet')
  })

  it('names what is wrong with a file before anything is sent', async () => {
    await open(library([]))
    choose(
      new File(['x'], 'notes.pdf', { type: 'application/pdf' }),
      new File([], 'empty.png', { type: 'image/png' }),
    )
    const rows = [...dom.host.querySelectorAll('.cf-staged li')]
    expect(rows[0]!.textContent).toContain('This type of file is not accepted')
    expect(rows[0]!.textContent).toContain('File ·')
    expect(rows[1]!.textContent).toContain('This file is empty.')
    expect(dom.button('Add files').disabled).toBe(true)
    expect(dom.writes()).toEqual([])
  })

  it('says a picture over 3 MB will be made smaller, and a file over 100 MB is refused', () => {
    expect(fileProblem({ name: 'a.jpg', type: 'image/jpeg', size: 5_000_000 }, limits)).toBeNull()
    expect(needsShrink({ name: 'a.jpg', type: 'image/jpeg', size: 5_000_000 }, limits)).toBe(true)
    expect(needsShrink({ name: 'a.jpg', type: 'image/jpeg', size: 3_145_728 }, limits)).toBe(false)
    expect(needsShrink({ name: 'a.mp4', type: 'video/mp4', size: 50_000_000 }, limits)).toBe(false)
    expect(fileProblem({ name: 'a.jpg', type: 'image/jpeg', size: 104_857_601 }, limits)).toContain(
      'The limit is 100 MB',
    )
    expect(fileProblem({ name: 'a.mp4', type: 'video/mp4', size: 104_857_601 }, limits)).toContain(
      'The limit is 100 MB',
    )
  })

  it('shows that a big picture is made smaller, and says so plainly when this browser cannot', async () => {
    await open(library([]))
    choose(jpeg(3_145_729, 'huge.jpg'))
    expect(dom.text()).toContain('Over 3 MB. It will be made smaller, as a JPEG, when you add it.')
    tick()
    await dom.click('Add 1 file')
    expect(dom.text()).toContain('could not be made smaller than 3 MB here')
    expect(dom.writes()).toEqual([])
  })

  it('needs the rights tick before it adds anything', async () => {
    await open(library([]))
    choose(jpeg())
    await dom.click('Add 1 file')
    expect(dom.text()).toContain('Tick the box to say you have the right to use these files')
    expect(dom.writes()).toEqual([])
  })

  it('sends each file as its own bytes with its name and the rights tick, then shows the list again', async () => {
    await open(library([]))
    choose(jpeg(1000), mp4(2000))
    tick()
    dom.replies.push(
      { status: 201, body: { file: file() } },
      { status: 201, body: { file: video() } },
      { status: 200, body: library([file(), video()]) },
    )
    await dom.click('Add 2 files')
    const writes = dom.writes()
    expect(writes).toHaveLength(2)
    expect(writes[0]).toMatchObject({ url: path, method: 'POST', body: { bytes: 1000 } })
    expect(writes[0]!.headers).toMatchObject({ 'x-file-name': 'tomato-box.jpg', 'x-rights-confirmed': 'yes' })
    expect(writes[1]).toMatchObject({ body: { bytes: 2000 } })
    expect(dom.text()).toContain('2 files are added.')
    expect(dom.host.querySelectorAll('.cf-card')).toHaveLength(2)
    expect(dom.host.querySelectorAll('.cf-staged li')).toHaveLength(0)
  })

  it("shows the platform's sentence against the file it refused and keeps the others added", async () => {
    await open(library([]))
    choose(jpeg(1000, 'a.jpg'), jpeg(1001, 'b.jpg'))
    tick()
    dom.replies.push(
      refusal(
        409,
        'duplicate_photo',
        'This photo is already in your library (or waiting for you to confirm).',
      ),
      { status: 201, body: { file: file({ title: 'b.jpg' }) } },
      { status: 200, body: library([file({ title: 'b.jpg' })]) },
    )
    await dom.click('Add 2 files')
    expect(dom.text()).toContain('1 file is added.')
    const rows = [...dom.host.querySelectorAll('.cf-staged li')]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.textContent).toContain('a.jpg')
    expect(rows[0]!.textContent).toContain('This photo is already in your library')
  })

  it('lets a file be left out of the batch', async () => {
    await open(library([]))
    choose(jpeg(1000, 'a.jpg'), jpeg(1001, 'b.jpg'))
    await dom.click('Leave out', 0)
    const rows = [...dom.host.querySelectorAll('.cf-staged li')]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.textContent).toContain('b.jpg')
  })

  it('asks before removing, says posts keep the file, and removes with a POST', async () => {
    await open(library([file({ usedIn: 2 })]))
    await dom.click('Remove')
    expect(dom.text()).toContain('Posts already made keep it.')
    expect(dom.writes()).toEqual([])
    dom.replies.push({ status: 200, body: { ok: true } }, { status: 200, body: library([]) })
    await dom.click('Yes, remove it')
    expect(dom.writes()).toEqual([{ url: `${path}/${file().id}/remove`, method: 'POST', body: {} }])
    expect(dom.text()).toContain(
      'tomato-box.jpg is removed. No new post will use it. Posts already made keep it.',
    )
    expect(dom.host.querySelectorAll('.cf-card')).toHaveLength(0)
  })

  it('keeps the file when the owner says keep it', async () => {
    await open(library([file()]))
    await dom.click('Remove')
    await dom.click('Keep it')
    expect(dom.writes()).toEqual([])
    expect(dom.host.querySelectorAll('.cf-card')).toHaveLength(1)
  })

  it.each(['approver', 'viewer'] as const)(
    'gives a %s the files to look at, with nothing to add or remove',
    async (role) => {
      await open(library([file()]), role)
      expect(dom.host.querySelectorAll('.cf-card')).toHaveLength(1)
      expect(dom.buttons('Choose files')).toHaveLength(0)
      expect(dom.buttons('Remove')).toHaveLength(0)
      expect(dom.text()).toContain('Only the owner and brand admins can add or remove files.')
    },
  )

  it('lists what was made under Made with AI and every price under Estimates, with where each stands', async () => {
    const row = (id: string, state: string, title: string, over: Record<string, unknown> = {}) => ({
      id,
      ideaId: null,
      method: 'ai_video',
      tool: 'runway',
      title,
      detail: 'Three clips.',
      amountInrMicros: '450000000',
      state,
      createdAt: '2026-12-20T09:00:00.000Z',
      decidedAt: state === 'waiting' ? null : '2026-12-20T10:00:00.000Z',
      madeAt: null,
      contentItemId: null,
      contentVersionId: null,
      makeError: null,
      ...over,
    })
    const post = '00000000-0000-4000-8000-0000000000b1'
    const version = '00000000-0000-4000-8000-0000000000b2'
    dom.replies.push({ status: 200, body: library([file()]) })
    dom.replies.push({
      status: 200,
      body: {
        credit: { limitInr: 10000, leftInrMicros: '9000000000', balanceInrMicros: '9000000000' },
        items: [
          row('00000000-0000-4000-8000-0000000000a1', 'waiting', 'Waiting reel'),
          row('00000000-0000-4000-8000-0000000000a2', 'approved', 'Approved reel'),
          row('00000000-0000-4000-8000-0000000000a3', 'made', 'Made picture', {
            method: 'canva',
            tool: 'platform',
            amountInrMicros: '10000000',
            madeAt: '2026-12-20T10:00:00.000Z',
            contentItemId: post,
            contentVersionId: version,
          }),
        ],
      },
    })
    await dom.mount(<ContentScreen brandId={brandId} />, sessionAs('owner'))
    await dom.click('Made with AI (1)')
    expect(dom.text()).toContain('Made picture')
    expect(dom.text()).toContain('₹10')
    expect(dom.text()).not.toContain('Approved reel')
    expect(dom.host.querySelector('img')?.getAttribute('src')).toBe(
      `/api/v1/brands/${brandId}/content/${post}/versions/${version}/picture`,
    )
    expect(dom.host.querySelector(`a[href$="/inbox/${post}"]`)?.textContent).toBe('Open the post')
    await dom.click('Estimates (1)')
    expect(dom.text()).toContain('Waiting reel')
    expect(dom.text()).toContain('Waiting for your yes')
    expect(dom.text()).toContain('Approved reel')
    expect(dom.text()).toContain('Approved, to be made')
  })

  it('lets a brand admin add files', async () => {
    await open(library([]), 'brand_admin')
    expect(dom.button('Choose files')).toBeTruthy()
  })

  it('says honestly that nothing has been made with AI yet, and that no estimate is waiting', async () => {
    await open(library([file()]))
    await dom.click('Made with AI (0)')
    expect(dom.text()).toContain('Nothing has been made with AI yet')
    expect(dom.host.querySelectorAll('.cf-card')).toHaveLength(0)
    await dom.click('Estimates (0)')
    expect(dom.text()).toContain('No estimates are waiting')
  })

  it('says it could not load, and loads again on retry', async () => {
    dom.replies.push(
      refusal(500, 'internal_error', 'x'),
      { status: 200, body: { credit: null, items: [] } },
      { status: 200, body: library([]) },
    )
    await dom.mount(<ContentScreen brandId={brandId} />, sessionAs('owner'))
    expect(dom.text()).toContain('Could not load your files.')
    await dom.click('Try again')
    expect(dom.text()).toContain('No files yet')
  })

  it('has a Content entry after the Approval inbox for owner, admin, approver and viewer, not sales', () => {
    const labels = (role: Parameters<typeof menuFor>[0]) => menuFor(role).map((e) => e.label)
    for (const role of ['owner', 'brand_admin', 'approver', 'viewer'] as const) {
      const all = labels(role)
      expect(all).toContain('Content')
      if (all.includes('Approval inbox'))
        expect(all.indexOf('Content')).toBe(all.indexOf('Approval inbox') + 1)
    }
    expect(labels('sales_contact')).not.toContain('Content')
    expect(
      menuFor('owner')
        .find((e) => e.id === 'content')
        ?.path('b1'),
    ).toBe('/b/b1/content')
    expect(SideMenu).toBeTypeOf('function')
  })
})
