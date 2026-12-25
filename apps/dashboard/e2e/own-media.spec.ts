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

// The owner's own video for a post: chosen on the post, saved as a new version that waits for approval, played in
// the page and downloaded as it is from Ready to post. An approved post has its approval taken back first.
// The file only needs the bytes of an MP4 (the platform reads the type from them, never from the name).

const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(4096, 1)])

async function waitingPosts(page: Page, brandId: string): Promise<void> {
  await page.goto(`/b/${brandId}/calendar`)
  await page.getByRole('button', { name: 'Plan next week' }).click()
  await expect(page.getByRole('status').filter({ hasText: /The week is planned/ })).toBeVisible()
  const slots = page.locator('li.cal-slot')
  await expect(async () => {
    await page.reload()
    await expect(slots.filter({ hasText: 'Waiting for you' }).first()).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })
}

for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`my own video becomes a new version, is approved, played and downloaded as it is (${name})`, async ({
    page,
  }) => {
    test.setTimeout(420_000)
    const brandId = await makeBrand(unique(`own-media-${name}`))
    brands.push(brandId)
    await makeApprovedBrief(brandId)
    const owner = await makeUser({
      email: `${unique('owner')}@e2e.test`,
      platformOwner: true,
      enrolled: true,
    })
    await signIn(page, owner)
    await waitingPosts(page, brandId)
    await page.setViewportSize(size)

    await page.goto(`/b/${brandId}`)
    await page.locator('li.today-card').first().getByRole('link', { name: 'Look closer' }).click()
    await expect(page.getByRole('figure', { name: 'Preview of the post' })).toBeVisible()

    // A file with the wrong bytes is refused in plain words and nothing changes.
    await page.getByRole('button', { name: 'Use my own picture or video' }).click()
    const form = page.getByTestId('own-media')
    await form
      .getByLabel('The file')
      .setInputFiles({ name: 'notes.mp4', mimeType: 'video/mp4', buffer: Buffer.from('%PDF-1.7 hello') })
    await form.getByLabel('Describe it in a sentence').fill('Our bay, filmed on a phone')
    await form.getByRole('button', { name: 'Use this file' }).click()
    await expect(page.getByText(/or an MP4, MOV or WebM video/)).toBeVisible()

    // The real bytes become version 2, waiting for approval; the page plays it.
    await form.getByLabel('The file').setInputFiles({ name: 'bay.mp4', mimeType: 'video/mp4', buffer: MP4 })
    await form.getByRole('button', { name: 'Use this file' }).click()
    await expect(
      page.getByRole('status').filter({ hasText: /Your video is in place. Saved as version 2/ }),
    ).toBeVisible()
    await expect(page.locator('figure.phone video')).toHaveCount(1)
    if (name === 'phone') await expectNoHorizontalScroll(page)

    await page.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Approved. It is ready to post' })).toBeVisible()
    const panel = page.getByTestId('ready-to-post')
    await expect(panel.locator('video')).toHaveCount(1)
    await expect(panel.getByText('Upload the video you downloaded.')).toBeVisible()
    const download = panel.getByRole('link', { name: 'Download the video' })
    const reply = await page.request.get((await download.getAttribute('href'))!)
    expect(reply.status()).toBe(200)
    expect(reply.headers()['content-type']).toBe('video/mp4')
    expect(reply.headers()['content-disposition']).toMatch(/^attachment; filename=".+-v2\.mp4"$/)
    expect((await reply.body()).equals(MP4)).toBe(true)

    // On an approved post the form says the approval is taken back first, and does it.
    await page.getByRole('button', { name: 'Use my own picture or video' }).click()
    await expect(page.getByTestId('own-media-approved')).toBeVisible()
    await page
      .getByTestId('own-media')
      .getByLabel('The file')
      .setInputFiles({
        name: 'bay2.mp4',
        mimeType: 'video/mp4',
        buffer: Buffer.concat([MP4, Buffer.from('b')]),
      })
    await page.getByTestId('own-media').getByLabel('Describe it in a sentence').fill('Our bay, second take')
    await page.getByTestId('own-media').getByRole('button', { name: 'Use this file' }).click()
    await expect(page.getByRole('status').filter({ hasText: /version 4.*taken back/ })).toBeVisible()
    await expect(page.getByTestId('ready-to-post')).toHaveCount(0)
  })
}
