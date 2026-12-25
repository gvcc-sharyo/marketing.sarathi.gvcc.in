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

// A finished picture: made elsewhere (in Canva, say) with its words already in it, used for a post exactly as it is.

const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

const SLOTS = 3

// A 1080 by 1350 PNG with words drawn in it by the browser, as a Canva export would be.
async function finishedPng(page: Page, words: string): Promise<Buffer> {
  const base64 = await page.evaluate(async (text) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 1350
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#7a1f3d'
    ctx.fillRect(0, 0, 1080, 1350)
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 96px sans-serif'
    ctx.fillText(text, 60, 700)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
    let raw = ''
    for (const byte of new Uint8Array(await blob.arrayBuffer())) raw += String.fromCharCode(byte)
    return btoa(raw)
  }, words)
  return Buffer.from(base64, 'base64')
}

// The frame of the post's picture: 4:5 on Instagram, square on the other channels. It is shown whole, in that shape.
async function frameRatio(svg: string): Promise<number> {
  const found = svg.match(/<svg[^>]* width="(\d+)" height="(\d+)"/)
  return found ? Number(found[2]) / Number(found[1]) : 1
}

async function waitingPosts(page: Page, brandId: string): Promise<void> {
  await page.goto(`/b/${brandId}/calendar`)
  await page.getByRole('button', { name: 'Plan next week' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: `The week is planned: ${SLOTS} posts.` }),
  ).toBeVisible()
  const slots = page.locator('li.cal-slot')
  await expect(async () => {
    await page.reload()
    await expect(slots.filter({ hasText: 'Waiting for you' })).toHaveCount(SLOTS, { timeout: 2_000 })
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })
}

async function addFinishedOnReview(page: Page, words: string, alt: string): Promise<void> {
  await page.getByRole('button', { name: 'Use a finished picture' }).click()
  await expect(page.getByRole('heading', { name: 'Use a finished picture' })).toBeVisible()
  await page.getByLabel(/^Finished picture \(JPEG/).setInputFiles({
    name: 'diwali.png',
    mimeType: 'image/png',
    buffer: await finishedPng(page, words),
  })
  await page.getByLabel('Describe the picture in a few words').fill(alt)
  await page.getByRole('button', { name: 'Add and use this picture' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'The finished picture is in place. Saved as version 2.' }),
  ).toBeVisible()
}

test('a finished picture: add it on the post, see it as it is, check the words, approve, undo, and find it in the library', async ({
  page,
}) => {
  test.setTimeout(360_000)
  const brandId = await makeBrand(unique('finished'))
  brands.push(brandId)
  await makeApprovedBrief(brandId)
  const owner = await makeUser({ email: `${unique('owner')}@e2e.test`, platformOwner: true, enrolled: true })
  await signIn(page, owner)
  await waitingPosts(page, brandId)

  // ---- the review screen: add a finished picture from the device, there
  await page.goto(`/b/${brandId}`)
  await page.locator('li.today-card').first().getByRole('link', { name: 'Look closer' }).click()
  const figure = page.getByRole('figure', { name: 'Preview of the post' })
  await expect(figure).toBeVisible()
  const caption = await figure.locator('.phone-caption').innerText()
  await addFinishedOnReview(page, 'Diwali offer', 'Diwali offer: 20 percent off a ceramic coating')

  // The picture is the owner's own, said so in words, with the warning to check its words.
  await expect(figure.getByText('Your own finished picture.')).toBeVisible()
  await expect(
    figure.getByText('The words in the picture were put there by you; the platform did not check them'),
  ).toBeVisible()
  await expect(figure.getByText('Check the words in the picture yourself.')).toBeVisible()
  await expect(figure.getByText(/no AI image/)).toHaveCount(0)
  await expect(figure.locator('.phone-caption')).toHaveText(caption)
  await expect(page.getByText('All passed')).toBeVisible()

  // The served picture is the finished picture alone: nothing drawn over it, nothing fetched.
  const address = (await figure.getByRole('img').getAttribute('src'))!
  const served = await page.request.get(address)
  expect(served.status()).toBe(200)
  expect(served.headers()['content-security-policy']).toBe("default-src 'none'; sandbox")
  const svg = await served.text()
  expect(svg).toContain('data:image/png;base64,')
  expect(svg).not.toMatch(/<text|<rect|linearGradient|href="https?:/)
  // It is shown whole, in the shape it was made in (4:5), and large.
  const shown = (await figure.getByRole('img').boundingBox())!
  expect(shown.width).toBeGreaterThan(380)
  expect(shown.height / shown.width).toBeCloseTo(await frameRatio(svg), 1)
  await page.screenshot({ path: 'test-results/finished-review-desktop.png', fullPage: true })

  // One primary button on the screen: Approve. The others are smaller.
  await expect(page.locator('.post-actions .btn.primary')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveClass(/primary/)
  await expect(page.getByRole('button', { name: 'Use a finished picture' })).toHaveClass(/sm/)

  // Today names it too, and Approve is not blocked.
  await page.goto(`/b/${brandId}`)
  const card = page.locator('li.today-card').filter({ hasText: 'Check the words in the picture yourself.' })
  await expect(card).toHaveCount(1)
  await expect(card.getByRole('button', { name: 'Approve' })).toBeEnabled()
  await expect(card.locator('img.today-pic')).toBeVisible()

  // ---- approve, then undo: the finished picture is still the post's picture
  await card.getByRole('link', { name: 'Look closer' }).click()
  await expect(page.getByRole('figure', { name: 'Preview of the post' })).toBeVisible()
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Approved.')
  await page.getByRole('button', { name: 'Undo approval' }).click()
  await expect(page.getByText('Your own finished picture.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled()

  // ---- the Photos screen: under its own heading, not among the photos
  await page.goto(`/b/${brandId}/photos`)
  await expect(page.getByRole('heading', { name: 'Finished pictures', level: 2 })).toBeVisible()
  const finished = page.locator('section[aria-labelledby="h-finished"] li.photo-card')
  await expect(finished).toHaveCount(1)
  await expect(finished).toContainText('Diwali offer: 20 percent off a ceramic coating')
  await expect(page.locator('section[aria-labelledby="h-library"] li.photo-card')).toHaveCount(0)

  // ---- a picture the post already uses is marked, and a second post can pick it from the library
  await page.goto(`/b/${brandId}`)
  const others = page
    .locator('li.today-card')
    .filter({ hasNotText: 'Check the words in the picture yourself.' })
  await others.first().getByRole('link', { name: 'Look closer' }).click()
  await page.getByRole('button', { name: 'Use a finished picture' }).click()
  await expect(page.locator('.photo-pick img')).toHaveCount(1)
  await page.locator('.photo-pick button').click()
  await page.getByRole('button', { name: 'Use this picture', exact: true }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'The finished picture is in place. Saved as version 2.' }),
  ).toBeVisible()
})

test('a finished picture on a phone: whole and large, no sideways scroll, big touch targets', async ({
  page,
}) => {
  test.setTimeout(360_000)
  const brandId = await makeBrand(unique('finished-phone'))
  brands.push(brandId)
  await makeApprovedBrief(brandId)
  const owner = await makeUser({ email: `${unique('owner')}@e2e.test`, platformOwner: true, enrolled: true })
  await signIn(page, owner)
  await waitingPosts(page, brandId)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/b/${brandId}`)
  await page.locator('li.today-card').first().getByRole('link', { name: 'Look closer' }).click()
  const figure = page.getByRole('figure', { name: 'Preview of the post' })
  await expect(figure).toBeVisible()
  await addFinishedOnReview(page, 'Diwali offer', 'Diwali offer: 20 percent off a ceramic coating')
  await expect(figure.getByText('Check the words in the picture yourself.')).toBeVisible()
  await expectNoHorizontalScroll(page)

  const shown = (await figure.getByRole('img').boundingBox())!
  expect(shown.width).toBeGreaterThan(300)
  const phoneSvg = await (await page.request.get((await figure.getByRole('img').getAttribute('src'))!)).text()
  expect(shown.height / shown.width).toBeCloseTo(await frameRatio(phoneSvg), 1)
  const small = await page.locator('main').evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>('button, a.btn'))
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({
        name: (el.innerText || el.id || el.className || el.outerHTML).slice(0, 60),
        h: el.getBoundingClientRect().height,
      }))
      .filter((t) => t.h < 43.5),
  )
  expect(small, 'touch targets under 44 px').toEqual([])
  await page.screenshot({ path: 'test-results/finished-review-phone.png', fullPage: true })

  await page.goto(`/b/${brandId}`)
  await expectNoHorizontalScroll(page)
  const card = page.locator('li.today-card').filter({ hasText: 'Check the words in the picture yourself.' })
  await expect(card).toHaveCount(1)
  await expect(card.getByRole('button', { name: 'Approve' })).toBeVisible()
  await page.screenshot({ path: 'test-results/finished-today-phone.png', fullPage: true })

  await page.goto(`/b/${brandId}/photos`)
  await expectNoHorizontalScroll(page)
  await expect(page.getByRole('heading', { name: 'Finished pictures', level: 2 })).toBeVisible()
})
