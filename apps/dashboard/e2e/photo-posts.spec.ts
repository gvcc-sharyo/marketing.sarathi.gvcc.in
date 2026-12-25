import { expect, test, type Page } from '@playwright/test'
import {
  closeBrand,
  expectNoHorizontalScroll,
  makeApprovedBrief,
  makeBrand,
  makeUser,
  signIn,
  unique,
} from './control.ts'

// Posts left waiting would turn overdue when a later spec moves the clock: a closed brand raises none.
const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

const SLOTS = 3

// A real JPEG, drawn by the browser itself, so the file the screen sends is what a camera or a site would give.
async function jpegFrom(page: Page, hue: number): Promise<Buffer> {
  const base64 = await page.evaluate(async (h) => {
    const canvas = document.createElement('canvas')
    canvas.width = 800
    canvas.height = 600
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = `hsl(${h}, 70%, 45%)`
    ctx.fillRect(0, 0, 800, 600)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(120, 120, 280, 360)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.8))
    let text = ''
    for (const byte of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(byte)
    return btoa(text)
  }, hue)
  return Buffer.from(base64, 'base64')
}

async function addDevicePhoto(page: Page, hue: number, subject: string, alt: string): Promise<void> {
  await page.getByLabel(/^Photo \(JPEG/).setInputFiles({
    name: `photo-${hue}.jpg`,
    mimeType: 'image/jpeg',
    buffer: await jpegFrom(page, hue),
  })
  await page.getByLabel('What product is in the photo?').first().fill(subject)
  await page.getByLabel('Describe the photo in a few words').first().fill(alt)
  await page.getByRole('button', { name: 'Add photo' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'The photo is in your library.' })).toBeVisible()
}

// The stand-in writer words the first variant "Protection you can see" (see decision-script.ts), so a photo whose
// product is "Protection" is the photo of that post; "Fitting" is the other one the owner swaps in.
test('photo posts: add photos, see one on Today and in review, replace it and approve', async ({ page }) => {
  test.setTimeout(360_000)
  const brandId = await makeBrand(unique('photos'))
  brands.push(brandId)
  await makeApprovedBrief(brandId)
  const owner = await makeUser({ email: `${unique('owner')}@e2e.test`, platformOwner: true, enrolled: true })
  await signIn(page, owner)

  // ---- the Photos screen: empty first, then two photos from the device
  await page.goto(`/b/${brandId}/photos`)
  await expect(page.getByRole('heading', { name: 'Photos', level: 1 })).toBeVisible()
  await expect(page.getByText('No photos yet.')).toBeVisible()
  await addDevicePhoto(page, 200, 'Protection', 'A white bottle against a blue wall')
  await addDevicePhoto(page, 20, 'Fitting', 'A film roll on a table')
  const cards = page.locator('li.photo-card')
  await expect(cards).toHaveCount(2)
  for (const picture of await cards.locator('img.photo-thumb').all()) {
    await expect(picture).toBeVisible()
    expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  }
  // A file that is not a picture is refused in words, whatever its name says.
  await page.getByLabel(/^Photo \(JPEG/).setInputFiles({
    name: 'fake.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'),
  })
  await page.getByLabel('What product is in the photo?').first().fill('Fake')
  await page.getByLabel('Describe the photo in a few words').first().fill('Fake')
  await page.getByRole('button', { name: 'Add photo' }).click()
  await expect(page.locator('p.errtext').first()).toContainText(/JPEG, PNG or WebP/)
  await expect(cards).toHaveCount(2)

  // ---- on a phone the screen has no sideways scroll and every control is at least 44 px high
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(cards).toHaveCount(2)
  await expectNoHorizontalScroll(page)
  const small = await page.locator('main').evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>('button, a.btn'))
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ name: (el.innerText || el.id).slice(0, 40), h: el.getBoundingClientRect().height }))
      .filter((t) => t.h < 43.5),
  )
  expect(small, 'touch targets under 44 px').toEqual([])
  await page.screenshot({ path: 'test-results/photos-phone.png', fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })

  // ---- plan the week: each post is made on the photo of its product
  await page.goto(`/b/${brandId}/calendar`)
  await page.getByRole('button', { name: 'Plan next week' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: `The week is planned: ${SLOTS} posts.` }),
  ).toBeVisible()
  const slots = page.locator('li.cal-slot')
  await expect(slots).toHaveCount(SLOTS)
  await expect(async () => {
    await page.reload()
    await expect(slots.filter({ hasText: 'Waiting for you' })).toHaveCount(SLOTS, { timeout: 2_000 })
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })

  // ---- Today: the cards show the photo, not a text card, and say nothing about a missing photo
  await page.goto(`/b/${brandId}`)
  const today = page.locator('li.today-card')
  await expect(today).toHaveCount(SLOTS)
  await expect(today.getByText('No photo yet')).toHaveCount(0)
  const srcs: string[] = []
  for (const picture of await today.locator('img.today-pic').all()) {
    await expect(picture).toBeVisible()
    expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    // The page holds an address, never the picture's text; the address serves an inert image with the photo in it.
    const address = (await picture.getAttribute('src'))!
    expect(address).toMatch(
      /^\/api\/v1\/brands\/[0-9a-f-]+\/content\/[0-9a-f-]+\/versions\/[0-9a-f-]+\/picture$/,
    )
    const served = await page.request.get(address)
    expect(served.status()).toBe(200)
    expect(served.headers()['content-type']).toMatch(/^image\/svg\+xml/)
    expect(served.headers()['x-content-type-options']).toBe('nosniff')
    expect(served.headers()['content-security-policy']).toBe("default-src 'none'; sandbox")
    const src = await served.text()
    expect(src).toContain('data:image/jpeg;base64,')
    // Nothing in the picture reaches outside it: no address other than its own data.
    expect(src).not.toMatch(/href="https?:/)
    srcs.push(src)
  }
  expect(srcs).toHaveLength(SLOTS)

  // ---- review: the label names the product; replace the photo; the words stay
  await today.first().getByRole('link', { name: 'Look closer' }).click()
  const figure = page.getByRole('figure', { name: 'Preview of the post' })
  await expect(figure.getByText('Your own photo: Protection.')).toBeVisible()
  const pictureText = async () =>
    (await page.request.get((await figure.getByRole('img').getAttribute('src'))!)).text()
  const before = await pictureText()
  const caption = await figure.locator('.phone-caption').innerText()
  await page.getByRole('button', { name: 'Replace the photo' }).click()
  await expect(page.getByRole('heading', { name: 'Replace the photo' })).toBeVisible()
  await expect(page.getByText('In use now')).toHaveCount(1)
  await page.locator('.photo-pick button:not([disabled])').click()
  await page.getByRole('button', { name: 'Use this photo' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'The photo is replaced. Saved as version 2.' }),
  ).toBeVisible()
  await expect(figure.getByText('Your own photo: Fitting.')).toBeVisible()
  const after = await pictureText()
  expect(after).not.toBe(before)
  expect(after).toContain('data:image/jpeg;base64,')
  await expect(figure.locator('.phone-caption')).toHaveText(caption)
  await expect(page.getByText('All passed')).toBeVisible()

  // ---- approve the new version
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Approved.')
})
