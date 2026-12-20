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

// Manual posting: an approved post is handed to the owner as a picture to download and one text to copy; the owner
// posts it by hand and marks it. Today lists what is ready, the Calendar shows the three states, and "not posted
// after all" puts the post back. The stand-in model writes the posts; no platform is contacted.

const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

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
  test(`an approved post is handed over, marked as posted, shown in Today and the Calendar, and taken back (${name})`, async ({
    page,
    context,
  }) => {
    test.setTimeout(420_000)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const brandId = await makeBrand(unique(`manual-${name}`))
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

    // Approve the first post from its own screen: the panel appears and the notice points to it.
    await page.goto(`/b/${brandId}`)
    await page.locator('li.today-card').first().getByRole('link', { name: 'Look closer' }).click()
    await expect(page.getByRole('figure', { name: 'Preview of the post' })).toBeVisible()
    const itemUrl = page.url()
    await expect(page.getByTestId('ready-to-post')).toHaveCount(0)
    await page.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Approved. It is ready to post' })).toBeVisible()
    const panel = page.getByTestId('ready-to-post')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { name: 'Ready to post' })).toBeVisible()

    // The picture downloads as a PNG; the caption copies in one press and equals what the box shows.
    const download = panel.getByRole('link', { name: 'Download the picture' })
    const reply = await page.request.get((await download.getAttribute('href'))!)
    expect(reply.status()).toBe(200)
    expect(reply.headers()['content-type']).toBe('image/png')
    expect(reply.headers()['content-disposition']).toMatch(/^attachment; filename=".+\.png"$/)
    const bytes = await reply.body()
    expect(bytes.subarray(1, 4).toString()).toBe('PNG')
    expect(bytes.readUInt32BE(16)).toBe(1080)
    const shown = await panel.getByLabel('The caption, with its call to action and hashtags').inputValue()
    expect(shown.length).toBeGreaterThan(10)
    await panel.getByRole('button', { name: 'Copy the caption' }).click()
    await expect(panel.getByRole('button', { name: 'Caption copied' })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown)
    await expect(panel.getByText(/^Open \w+ and start a new post\.$/)).toBeVisible()
    if (name === 'phone') {
      await expectNoHorizontalScroll(page)
      await page.screenshot({ path: 'test-results/ready-to-post-phone.png', fullPage: true })
    }

    // Today lists it under Ready to post, with a button back to this screen.
    await page.goto(`/b/${brandId}`)
    const ready = page.getByTestId('today-ready')
    await expect(ready.getByRole('heading', { name: /Ready to post \(1\)/ })).toBeVisible()
    if (name === 'phone') await expectNoHorizontalScroll(page)
    await ready.getByRole('link', { name: 'Post it' }).click()
    await expect(page.getByTestId('ready-to-post')).toBeVisible()

    // The Calendar says Ready to post for it.
    await page.goto(`/b/${brandId}/calendar`)
    await expect(page.locator('li.cal-slot').filter({ hasText: 'Ready to post' })).toHaveCount(1)

    // "I posted it" with a link (a link that is not https is refused before anything is sent).
    await page.goto(itemUrl)
    await page.getByRole('button', { name: 'I posted it' }).click()
    await page.getByLabel('Link to the post (if you have it)').fill('http://insecure.example/p')
    await page.getByRole('button', { name: 'Save: I posted it' }).click()
    await expect(page.getByText('The link must start with https://')).toBeVisible()
    await page.getByLabel('Link to the post (if you have it)').fill('https://www.instagram.com/p/e2e123/')
    await page.getByRole('button', { name: 'Save: I posted it' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Marked as posted' })).toBeVisible()
    const posted = page.getByTestId('posted')
    await expect(posted).toContainText('Posted on')
    await expect(posted.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute(
      'href',
      'https://www.instagram.com/p/e2e123/',
    )
    await expect(page.locator('.page-head .tag')).toHaveText('Posted')
    // A posted post is closed: no approval to take back, no edit.
    await expect(page.getByRole('button', { name: 'Undo approval' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
    if (name === 'phone') await expectNoHorizontalScroll(page)

    // Today moves it to "Posted lately"; the Calendar says Posted.
    await page.goto(`/b/${brandId}`)
    await expect(page.getByTestId('today-ready')).toHaveCount(0)
    await expect(page.getByTestId('today-posted')).toContainText('Posted')
    await page.goto(`/b/${brandId}/calendar`)
    await expect(page.locator('li.cal-slot').filter({ hasText: 'Posted' })).toHaveCount(1)

    // Not posted after all: back to ready, same words, and the audit log has both entries.
    await page.goto(itemUrl)
    await page.getByRole('button', { name: 'Not posted after all' }).click()
    await expect(
      page.getByRole('status').filter({ hasText: 'Not posted after all. The post is ready to post again.' }),
    ).toBeVisible()
    await expect(page.getByTestId('ready-to-post')).toBeVisible()
    await expect(page.locator('.page-head .tag')).toHaveText('Ready to post')
    await page.goto(`/b/${brandId}/settings/audit`)
    const entries = page.locator('tbody tr')
    await expect(entries.filter({ hasText: 'Marked a post as posted' })).toHaveCount(1)
    await expect(entries.filter({ hasText: 'Took a post back to ready' })).toHaveCount(1)
  })
}
