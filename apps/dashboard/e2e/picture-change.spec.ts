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

// "Ask for changes" about the picture, the version history that can be looked at and compared, and the signs that a
// new version came after the owner's comment.

const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

async function waitingPost(page: Page, brandId: string): Promise<void> {
  await page.goto(`/b/${brandId}/content`)
  await page.getByRole('button', { name: 'Plan the week' }).click()
  await expect(page.getByRole('status').filter({ hasText: /The week is planned/ })).toBeVisible()
  const slots = page.locator('li.slot')
  await expect(async () => {
    await page.reload()
    await expect(slots.filter({ hasText: 'Waiting for you' }).first()).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })
}

async function openFirstPost(page: Page, brandId: string): Promise<void> {
  await page.goto(`/b/${brandId}`)
  await page.locator('li.today-card').first().getByRole('link', { name: 'Look closer' }).click()
  await expect(page.getByRole('figure', { name: 'Preview of the post' })).toBeVisible()
}

async function askAboutPicture(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Ask for changes' }).click()
  await page
    .getByLabel('What should change?')
    .fill('The background and the bottle are both white. Change the layout.')
  await page.getByRole('button', { name: 'Send the comment' }).click()
  await expect(
    page
      .getByRole('status')
      .filter({
        hasText: 'The writer is working on your comment. A new version will appear here and in the inbox.',
      })
      .first(),
  ).toBeVisible()
}

async function untilVersion(page: Page, brandId: string, n: number): Promise<void> {
  await expect(async () => {
    await page.goto(`/b/${brandId}`)
    await expect(page.locator('[data-marker="after-comment"]').first()).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })
  expect(n).toBeGreaterThan(1)
}

for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`a comment about the picture gives a new version marked in Today and the inbox; its history can be looked at, compared and used again (${name})`, async ({
    page,
  }) => {
    test.setTimeout(420_000)
    const brandId = await makeBrand(unique(`picture-${name}`))
    brands.push(brandId)
    await makeApprovedBrief(brandId)
    const owner = await makeUser({
      email: `${unique('owner')}@e2e.test`,
      platformOwner: true,
      enrolled: true,
    })
    await signIn(page, owner)
    await waitingPost(page, brandId)
    await page.setViewportSize(size)
    await openFirstPost(page, brandId)
    const here = page.url()
    await askAboutPicture(page)
    // The line stays for as long as the writer works, after a reload too.
    await page.reload()
    await expect(page.getByTestId('writer-working')).toHaveText(
      'The writer is working on your comment. A new version will appear here and in the inbox.',
    )
    await untilVersion(page, brandId, 2)

    // Today and the inbox mark it.
    const card = page.locator('li.today-card').filter({ has: page.locator('[data-marker="after-comment"]') })
    await expect(card.getByText('New version after your comment')).toBeVisible()
    await page.goto(`/b/${brandId}/inbox`)
    await expect(page.locator('ul.inbox').getByText('New version after your comment')).toBeVisible()

    // The new version is drawn from the choice (a navy background), not the old plain template.
    await page.goto(here)
    await expect(page.getByText(/version 2 of 2/)).toBeVisible()
    const src = (await page
      .getByRole('figure', { name: 'Preview of the post' })
      .getByRole('img')
      .getAttribute('src'))!
    const svg = await (await page.request.get(src)).text()
    expect(svg).toContain('fill="#0b1d3a"')
    if (name === 'phone') await expectNoHorizontalScroll(page)

    // The history: closed until asked for, each version a button, the comment under its version.
    await page.getByText('Version history', { exact: true }).click()
    await expect(
      page.getByText('Change request: "The background and the bottle are both white.'),
    ).toBeVisible()
    await page.locator('.hist-pick', { hasText: 'Version 1' }).click()
    await expect(page.getByTestId('old-version')).toContainText('Version 1, not the one waiting.')
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
    await page.screenshot({ path: `test-results/history-old-${name}.png`, fullPage: true })

    // Compare: two frames, side by side on a desktop and stacked on a phone, the differing words marked.
    await page.getByRole('button', { name: 'Compare version 2' }).click()
    await expect(page.getByRole('heading', { name: 'Comparing version 1 with version 2' })).toBeVisible()
    const cols = page.locator('.compare-col')
    await expect(cols).toHaveCount(2)
    const a = (await cols.nth(0).boundingBox())!
    const b = (await cols.nth(1).boundingBox())!
    if (name === 'desktop') {
      expect(Math.abs(a.y - b.y)).toBeLessThan(4)
      expect(b.x).toBeGreaterThan(a.x + a.width - 4)
    } else {
      expect(b.y).toBeGreaterThan(a.y + a.height - 4)
      await expectNoHorizontalScroll(page)
    }
    await page.screenshot({ path: `test-results/history-compare-${name}.png`, fullPage: true })
    await page.getByRole('button', { name: 'Close the comparison' }).click()

    // Use this version again: a new version through the checks, nothing approved.
    await page.getByRole('button', { name: 'Use this version again' }).click()
    await expect(
      page.getByRole('status').filter({ hasText: 'Version 1 is used again. Saved as version 3.' }),
    ).toBeVisible()
    await expect(page.getByText(/version 3 of 3/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled()
    // Back on the newest in one click from an older one.
    await page.getByText('Version history', { exact: true }).click()
    await page.locator('.hist-pick', { hasText: 'Version 2' }).click()
    await page.getByRole('button', { name: 'Back to the newest' }).first().click()
    await expect(page.getByTestId('old-version')).toHaveCount(0)
  })
}

// A 1080 by 1350 PNG with words drawn in it, as a Canva export would be.
async function finishedPng(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 1350
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, 1080, 1350)
    ctx.fillStyle = '#7a1f3d'
    ctx.font = 'bold 96px sans-serif'
    ctx.fillText('Diwali offer', 60, 700)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
    let raw = ''
    for (const byte of new Uint8Array(await blob.arrayBuffer())) raw += String.fromCharCode(byte)
    return btoa(raw)
  })
  return Buffer.from(base64, 'base64')
}

test('a comment about the picture of a post on a finished picture keeps it, says so, and offers the platform picture', async ({
  page,
}) => {
  test.setTimeout(420_000)
  const brandId = await makeBrand(unique('picture-finished'))
  brands.push(brandId)
  await makeApprovedBrief(brandId)
  const owner = await makeUser({ email: `${unique('owner')}@e2e.test`, platformOwner: true, enrolled: true })
  await signIn(page, owner)
  await waitingPost(page, brandId)
  await openFirstPost(page, brandId)
  const here = page.url()
  await page.getByRole('button', { name: 'Use a finished picture' }).click()
  await page.getByLabel(/^Finished picture \(JPEG/).setInputFiles({
    name: 'diwali.png',
    mimeType: 'image/png',
    buffer: await finishedPng(page),
  })
  await page.getByLabel('Describe the picture in a few words').fill('Diwali offer: 20 percent off')
  await page.getByRole('button', { name: 'Add and use this picture' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'The finished picture is in place.' }),
  ).toBeVisible()

  await askAboutPicture(page)
  await untilVersion(page, brandId, 3)
  await page.goto(here)
  await expect(page.getByText(/version 3 of 3/)).toBeVisible()
  // Not dropped: the picture is still the owner's, and the page says so in plain words.
  const notice = page.getByTestId('finished-kept')
  await expect(notice).toContainText('Your finished picture was kept.')
  await expect(notice).toContainText('a deep navy background')
  await expect(notice).toContainText('To change a finished picture, upload another one')
  const figure = page.getByRole('figure', { name: 'Preview of the post' })
  await expect(figure.getByText('Your own finished picture.')).toBeVisible()
  const svg = await (await page.request.get((await figure.getByRole('img').getAttribute('src'))!)).text()
  expect(svg).toContain('data:image/png;base64,')
  expect(svg).not.toContain('#0b1d3a')

  // The choice: the platform's own picture, with what the comment asked.
  await notice.getByRole('button', { name: "Make this post with the platform's own picture instead" }).click()
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: "The post now has the platform's own picture. Saved as version 4." }),
  ).toBeVisible()
  await expect(page.getByTestId('finished-kept')).toHaveCount(0)
  const after = await (
    await page.request.get(
      (await page.getByRole('figure', { name: 'Preview of the post' }).getByRole('img').getAttribute('src'))!,
    )
  ).text()
  expect(after).toContain('fill="#0b1d3a"')
})
