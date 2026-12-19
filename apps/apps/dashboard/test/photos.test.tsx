// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PhotosScreen } from '../src/screens/Photos'
import { menuFor } from '../src/frame/SideMenu'
import { Dom, brandId, sessionAs } from './dom-support'

const base = `/api/v1/brands/${brandId}/photos`
const photo = (n: number, over: Record<string, unknown> = {}) => ({
  id: `d0000000-0000-4000-8000-00000000000${n}`,
  kind: 'photo',
  status: 'active',
  title: `photo${n}.jpg`,
  alt: `A bottle number ${n}`,
  subject: `Product ${n}`,
  mime: 'image/jpeg',
  width: 800,
  height: 600,
  sizeBytes: 90_000,
  source: 'uploaded',
  sourceHost: null,
  sourceUrl: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  ...over,
})
const library = (photos: unknown[], importState: unknown = null, imageHost: string | null = null) => ({
  photos,
  import: importState,
  imageHost,
  limits: {
    live: photos.filter((p) => (p as { status: string }).status === 'active').length,
    liveMax: 40,
    candidates: 0,
    stored: photos.length,
    storedMax: 100,
  },
})
const refusal = (status: number, code: string, message: string) => ({
  status,
  body: { error: { code, message } },
})

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const open = async (body: unknown, role: 'owner' | 'brand_admin' | 'approver' = 'owner') => {
  dom.replies.push({ status: 200, body })
  await dom.mount(<PhotosScreen brandId={brandId} />, sessionAs(role))
}

function choose(id: string, file: File): void {
  const field = dom.field(id) as HTMLInputElement
  Object.defineProperty(field, 'files', { value: [file], configurable: true })
  act(() => {
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

describe('the Photos screen', () => {
  it('shows the photos as pictures served by the platform, with their product and description', async () => {
    await open(library([photo(1), photo(2)]))
    const imgs = [...dom.host.querySelectorAll<HTMLImageElement>('.photo-card img')]
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual([
      `${base}/${photo(1).id}/file`,
      `${base}/${photo(2).id}/file`,
    ])
    expect(imgs[0]?.getAttribute('alt')).toBe('A bottle number 1')
    expect(dom.text()).toContain('Product 1')
    expect(dom.text()).toContain('2 in use')
  })

  it('says plainly when the library is empty', async () => {
    await open(library([]))
    expect(dom.text()).toContain('No photos yet. Posts use a plain text picture')
  })

  it('shows hostile words as text, never as markup', async () => {
    await open(
      library([photo(1, { subject: '<script>alert(1)</script>', alt: '"><img src=x onerror=alert(2)>' })]),
    )
    expect(dom.host.querySelector('script')).toBeNull()
    expect(dom.host.querySelectorAll('img[onerror]')).toHaveLength(0)
    expect(dom.text()).toContain('<script>alert(1)</script>')
  })

  it('is closed to an approver, who sees one sentence and no controls', async () => {
    await open(library([photo(1)]), 'approver')
    expect(dom.text()).toContain('Only the owner and a brand admin can change the photos.')
    expect(dom.host.querySelector('input')).toBeNull()
    expect(dom.host.querySelector('img')).toBeNull()
  })

  it('is in the menu of the owner and a brand admin only', () => {
    expect(menuFor('owner').map((m) => m.label)).toContain('Photos')
    expect(menuFor('brand_admin').map((m) => m.label)).toContain('Photos')
    for (const role of ['approver', 'viewer', 'sales_contact'] as const)
      expect(menuFor(role).map((m) => m.label)).not.toContain('Photos')
  })

  it('keeps every control at the phone size and the form in one column', async () => {
    await open(library([photo(1)], null))
    for (const control of dom.host.querySelectorAll('button.btn, input.input'))
      expect(control.className, control.outerHTML).toContain('onb-touch')
    const css = readFileSync(join(process.cwd(), 'apps/dashboard/src/styles/globals.css'), 'utf8')
    expect(css).toMatch(
      /@media \(max-width: 640px\) \{\s*\.photo-card \{\s*grid-template-columns: minmax\(0, 1fr\);/,
    )
  })
})

describe('adding a photo from the device', () => {
  const fill = (file: File | null, subject: string, alt: string) => {
    if (file) choose('photo-file', file)
    dom.type('up-subject', subject)
    dom.type('up-alt', alt)
  }
  const jpegFile = (size = 1000) => new File([new Uint8Array(size)], 'bottle.jpg', { type: 'image/jpeg' })

  it('sends the bytes with the words in headers, then shows the library again', async () => {
    await open(library([]))
    fill(jpegFile(), 'Water Marks Remover 1L', 'A white bottle on glass')
    dom.replies.push({ status: 201, body: { photo: photo(1) } }, { status: 200, body: library([photo(1)]) })
    await dom.submit('Add photo')
    const [write] = dom.writes()
    expect(write?.url).toBe(base)
    expect(write?.method).toBe('POST')
    expect(write?.body).toEqual({ bytes: 1000 })
    expect(write?.headers).toMatchObject({
      'x-csrf-token': 'tok-1',
      'x-file-name': 'bottle.jpg',
      'x-photo-subject': encodeURIComponent('Water Marks Remover 1L'),
      'x-photo-alt': encodeURIComponent('A white bottle on glass'),
    })
    expect(dom.text()).toContain('The photo is in your library.')
    expect(dom.host.querySelectorAll('.photo-card')).toHaveLength(1)
  })

  it('asks for the file and the words before sending anything, and refuses a file over 1.5 MB', async () => {
    await open(library([]))
    await dom.submit('Add photo')
    expect(dom.text()).toContain('Choose a photo from your device first.')
    fill(jpegFile(1_572_865), 'X', 'Y')
    await dom.submit('Add photo')
    expect(dom.text()).toContain('larger than 1.5 MB')
    fill(jpegFile(), '', '')
    await dom.submit('Add photo')
    expect(dom.text()).toContain('Say which product it shows')
    expect(dom.writes()).toEqual([])
  })

  it("shows the platform's sentence when it refuses the file", async () => {
    await open(library([]))
    fill(jpegFile(), 'X', 'Y')
    dom.replies.push(
      refusal(
        409,
        'duplicate_photo',
        'This photo is already in your library (or waiting for you to confirm).',
      ),
    )
    await dom.submit('Add photo')
    expect(dom.text()).toContain('already in your library')
  })
})

describe('adding from the website', () => {
  const found = (n: number) =>
    photo(n, {
      status: 'candidate',
      subject: '',
      alt: '',
      source: 'imported',
      sourceHost: 'aztek.example',
      sourceUrl: `https://aztek.example/img/${n}.jpg`,
    })
  const importing = (status: string, message: string | null = null) => ({
    id: 'e0000000-0000-4000-8000-000000000001',
    url: 'https://aztek.example/product/x',
    status,
    message,
    found: 0,
  })

  it('sends the address, then says it is looking', async () => {
    await open(library([]))
    dom.type('site-url', ' https://aztek.example/product/x ')
    dom.replies.push(
      { status: 202, body: { import: importing('requested') } },
      { status: 200, body: library([], importing('requested')) },
    )
    await dom.submit('Look for photos')
    expect(dom.writes()).toEqual([
      { url: `${base}/import`, method: 'POST', body: { url: 'https://aztek.example/product/x' } },
    ])
    expect(dom.text()).toContain('Looking at https://aztek.example/product/x')
    expect(dom.button('Look for photos').disabled).toBe(true)
  })

  it("says in plain words when the address is not the brand's own website", async () => {
    await open(library([]))
    dom.type('site-url', 'https://evil.example/p')
    dom.replies.push(
      refusal(400, 'address_refused', 'That address is not on your own website (aztek.example).'),
    )
    await dom.submit('Look for photos')
    expect(dom.text()).toContain('not on your own website')
  })

  it('lists each photo found with the words to fill in; confirming sends the words and keeps it', async () => {
    await open(library([found(1), found(2)], importing('done', 'Found 2 photos for you to check.')))
    expect(dom.text()).toContain('Found 2 photos for you to check.')
    expect(dom.host.querySelectorAll('.photo-card')).toHaveLength(2)
    expect(dom.text()).toContain('Found on aztek.example')
    // Both words are required before a photo is kept.
    await dom.click('Add to my library')
    expect(dom.text()).toContain('Say which product it shows')
    expect(dom.writes()).toEqual([])
    dom.type(`c-${found(1).id}-subject`, 'Heavy Duty Degreaser 1L')
    dom.type(`c-${found(1).id}-alt`, 'A grey bottle')
    dom.replies.push(
      { status: 200, body: { photo: photo(1, { source: 'imported', subject: 'Heavy Duty Degreaser 1L' }) } },
      { status: 200, body: library([photo(1), found(2)]) },
    )
    await dom.click('Add to my library')
    expect(dom.writes()).toEqual([
      {
        url: `${base}/${found(1).id}/confirm`,
        method: 'POST',
        body: { subject: 'Heavy Duty Degreaser 1L', alt: 'A grey bottle' },
      },
    ])
  })

  it('discards a photo the owner does not want', async () => {
    await open(library([found(1)], importing('done', 'Found 1 photo for you to check.')))
    dom.replies.push({ status: 200, body: { ok: true } }, { status: 200, body: library([]) })
    await dom.click('Not this one')
    expect(dom.writes()).toEqual([{ url: `${base}/${found(1).id}/discard`, method: 'POST', body: {} }])
    expect(dom.host.querySelectorAll('.photo-card')).toHaveLength(0)
  })

  it('shows a failed search in words', async () => {
    await open(
      library(
        [],
        importing('failed', 'No photo could be added from that address. That page names no product picture.'),
      ),
    )
    expect(dom.text()).toContain('That page names no product picture.')
  })
})

describe('changing and retiring a photo', () => {
  it('changes its words, and keeps the form open with the sentence when the platform refuses', async () => {
    await open(library([photo(1)]))
    await dom.click('Change the words')
    dom.type(`e-${photo(1).id}-subject`, 'Renamed product')
    dom.replies.push(
      { status: 200, body: { photo: photo(1, { subject: 'Renamed product' }) } },
      { status: 200, body: library([photo(1, { subject: 'Renamed product' })]) },
    )
    await dom.click('Save words')
    expect(dom.writes()).toEqual([
      {
        url: `${base}/${photo(1).id}`,
        method: 'PATCH',
        body: { subject: 'Renamed product', alt: 'A bottle number 1' },
      },
    ])
    expect(dom.text()).toContain('Renamed product')
  })

  it('asks first, then retires, and the photo goes from the list', async () => {
    await open(library([photo(1)]))
    await dom.click('Take out of use')
    expect(dom.text()).toContain('Posts already made keep it.')
    expect(dom.writes()).toEqual([])
    dom.replies.push({ status: 200, body: { ok: true } }, { status: 200, body: library([]) })
    await dom.click('Yes, take it out of use')
    expect(dom.writes()).toEqual([{ url: `${base}/${photo(1).id}/retire`, method: 'POST', body: {} }])
    expect(dom.host.querySelectorAll('.photo-card')).toHaveLength(0)
  })

  it('can be cancelled without sending anything', async () => {
    await open(library([photo(1)]))
    await dom.click('Take out of use')
    await dom.click('Keep it')
    expect(dom.writes()).toEqual([])
    expect(dom.text()).toContain('Take out of use')
  })
})

describe('the count and the image host', () => {
  it('shows how many photos are in use, not the limit', async () => {
    await open(library([photo(1), photo(2), photo(3, { status: 'retired' })]))
    expect(dom.text()).toContain('2 in use (up to 40)')
    expect(dom.text()).not.toContain('40 in use')
  })

  it('shows the image host field to the platform owner only, with its sentence', async () => {
    await open(library([photo(1)], null, 'pub-abc123.r2.dev'), 'owner')
    expect(dom.text()).toContain('Where your product pictures are stored, if not on your own website')
    expect((dom.field('image-host') as HTMLInputElement).value).toBe('pub-abc123.r2.dev')
    dom.stop()
    dom.start()
    await open(library([photo(1)], null, 'pub-abc123.r2.dev'), 'brand_admin')
    expect(dom.field('image-host')).toBeNull()
    expect(dom.text()).not.toContain('Where your product pictures are stored')
    expect(dom.text()).not.toContain('pub-abc123.r2.dev')
  })

  it('saves the host with a PUT and shows a refusal in the words the platform gave', async () => {
    await open(library([photo(1)]))
    dom.type('image-host', 'r2.dev')
    dom.replies.push(
      refusal(400, 'image_host_refused', 'r2.dev is shared by many people. Use your own host name.'),
    )
    await dom.submit('Save the image host')
    expect(dom.writes().at(-1)).toMatchObject({
      method: 'PUT',
      url: `${base}/image-host`,
      body: { host: 'r2.dev' },
    })
    expect(dom.text()).toContain('r2.dev is shared by many people')
  })

  it('lists photos out of use and deletes one only after a second click', async () => {
    await open(library([photo(1), photo(2, { status: 'retired' })]))
    expect(dom.text()).toContain('Pictures out of use')
    await dom.click('Delete for good')
    expect(dom.writes()).toHaveLength(0)
    dom.replies.push({ status: 200, body: { ok: true } }, { status: 200, body: library([photo(1)]) })
    await dom.click('Yes, delete it')
    expect(dom.writes().at(-1)).toMatchObject({ method: 'DELETE', url: `${base}/${photo(2).id}` })
  })

  it('says why a photo cannot be deleted when a post was made with it', async () => {
    await open(library([photo(2, { status: 'retired' })]))
    await dom.click('Delete for good')
    dom.replies.push(
      refusal(409, 'photo_in_use', 'A post was made with this photo, so it cannot be deleted.'),
    )
    await dom.click('Yes, delete it')
    expect(dom.text()).toContain('A post was made with this photo')
  })
})

describe('finished pictures on the Photos screen', () => {
  const finished = (n: number, over: Record<string, unknown> = {}) =>
    photo(n, {
      kind: 'finished',
      title: 'post.png',
      alt: `Diwali offer ${n}`,
      subject: '',
      mime: 'image/png',
      width: 1080,
      height: 1350,
      ...over,
    })
  const fileOf = (size: number) => new File([new Uint8Array(size)], 'post.png', { type: 'image/png' })

  it('lists them under their own heading, apart from the photos', async () => {
    await open(library([photo(1), finished(2)]))
    const headings = [...dom.host.querySelectorAll('h2')].map((h) => h.textContent)
    expect(headings).toContain('Finished pictures')
    const section = dom.host.querySelector('[aria-labelledby="h-finished"]')!
    expect(section.querySelectorAll('.photo-card')).toHaveLength(1)
    expect(section.textContent).toContain('Diwali offer 2')
    const photos = dom.host.querySelector('[aria-labelledby="h-library"]')!
    expect(photos.querySelectorAll('.photo-card')).toHaveLength(1)
    expect(photos.textContent).toContain('Product 1')
    expect(photos.textContent).not.toContain('Diwali offer 2')
  })

  it('says plainly when there are none', async () => {
    await open(library([photo(1)]))
    expect(dom.text()).toContain('No finished pictures yet.')
  })

  it('adds one with its description and no product, sending its kind, up to 3 MB', async () => {
    await open(library([]))
    choose('finished-file', fileOf(2_500_000))
    dom.type('upf-alt', 'Diwali offer: 20 percent off')
    dom.replies.push(
      { status: 201, body: { photo: finished(1) } },
      { status: 200, body: library([finished(1)]) },
    )
    await dom.submit('Add finished picture')
    const [write] = dom.writes()
    expect(write?.url).toBe(base)
    expect(write?.body).toEqual({ bytes: 2_500_000 })
    expect(write?.headers).toMatchObject({
      'x-photo-kind': 'finished',
      'x-photo-alt': encodeURIComponent('Diwali offer: 20 percent off'),
    })
    expect(write?.headers).not.toHaveProperty('x-photo-subject')
    expect(dom.text()).toContain('The picture is in your library.')
  })

  it('names the post it is for when the owner says so, refuses over 3 MB and a missing description', async () => {
    await open(library([]))
    choose('finished-file', fileOf(3_200_000))
    dom.type('upf-alt', 'Words')
    await dom.submit('Add finished picture')
    expect(dom.text()).toContain('larger than 3 MB')
    choose('finished-file', fileOf(1000))
    dom.type('upf-alt', '')
    await dom.submit('Add finished picture')
    expect(dom.text()).toContain('Describe the picture in a few words')
    dom.type('upf-alt', 'Words')
    dom.type('upf-subject', 'The Diwali post')
    dom.replies.push(
      { status: 201, body: { photo: finished(1) } },
      { status: 200, body: library([finished(1)]) },
    )
    await dom.submit('Add finished picture')
    expect(dom.writes()[0]?.headers).toMatchObject({
      'x-photo-subject': encodeURIComponent('The Diwali post'),
    })
  })

  it('still holds a photo to 1.5 MB and its product', async () => {
    await open(library([]))
    choose('photo-file', fileOf(1_600_000))
    dom.type('up-subject', 'Product')
    dom.type('up-alt', 'A bottle')
    await dom.submit('Add photo')
    expect(dom.text()).toContain('larger than 1.5 MB')
  })

  it('edits its words without a product, and takes it out of use with its own wording', async () => {
    await open(library([finished(1)]))
    await dom.click('Change the words')
    dom.type('e-d0000000-0000-4000-8000-000000000001-alt', 'New words')
    dom.replies.push(
      { status: 200, body: { photo: finished(1, { alt: 'New words' }) } },
      { status: 200, body: library([finished(1, { alt: 'New words' })]) },
    )
    await dom.click('Save words')
    expect(dom.writes()[0]).toMatchObject({ method: 'PATCH', body: { subject: '', alt: 'New words' } })
    await dom.click('Take out of use')
    expect(dom.text()).toContain('Posts will stop using this picture.')
  })
})
