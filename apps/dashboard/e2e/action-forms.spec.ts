import { expect, test, type Page } from '@playwright/test'
import { closeBrand, makeApprovedBrief, makeBrand, makeUser, signIn, unique } from './control.ts'

// The forms opened from the action bar (Reject, Comment, Ask for changes, Edit, Replace the photo, Use a finished
// picture) must open where the person is looking: inside the view and with their first field focused, on a desktop
// and on a phone. A form that opened far below the bar once looked like a button that did nothing.

const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

async function waitingPost(page: Page, brandId: string): Promise<void> {
  await page.goto(`/b/${brandId}/calendar`)
  await page.getByRole('button', { name: 'Plan next week' }).click()
  await expect(page.getByRole('status').filter({ hasText: /The week is planned/ })).toBeVisible()
  const slots = page.locator('li.cal-slot')
  await expect(async () => {
    await page.reload()
    await expect(slots.filter({ hasText: 'Waiting for you' }).first()).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })
}

const ACTIONS: { button: string; heading?: string }[] = [
  { button: 'Reject', heading: 'Why is it rejected?' },
  { button: 'Comment' },
  { button: 'Ask for changes' },
  { button: 'Edit' },
  { button: 'Replace the photo' },
  { button: 'Use a finished picture' },
]

async function checkEach(page: Page): Promise<void> {
  const viewport = page.viewportSize()!
  for (const action of ACTIONS) {
    await page.getByRole('button', { name: action.button, exact: true }).click()
    const panel = page.locator('.mode-panels > *').first()
    await expect(panel).toBeVisible()
    // Smooth scrolling takes a moment; the panel ends inside the view and the focus is in it.
    await expect(async () => {
      const box = (await panel.boundingBox())!
      expect(box.y, `${action.button}: its form starts in view`).toBeLessThan(viewport.height)
      const focused = await page.evaluate(() => {
        const el = document.activeElement
        return el !== null && el !== document.body && !!el.closest('.mode-panels')
      })
      expect(focused, `${action.button}: focus is in its form`).toBe(true)
      // The first field is in view and not hidden behind the sticky action bar.
      const field = await page.evaluate(() => {
        const r = document.activeElement!.getBoundingClientRect()
        const bar = document.querySelector('.post-actions')?.getBoundingClientRect()
        const barTop = bar && bar.top > 0 ? bar.top : window.innerHeight
        return { top: r.top, bottom: r.bottom, barTop }
      })
      expect(field.top, `${action.button}: its first field is in view`).toBeGreaterThanOrEqual(0)
      // A tall field may run under the bar; what must be seen is where the person starts to type.
      expect(
        field.top + 40,
        `${action.button}: the start of its first field is above the bar`,
      ).toBeLessThanOrEqual(Math.min(viewport.height, field.barTop))
    }).toPass({ timeout: 5_000 })
    // Close it again (the same button toggles it).
    await page.getByRole('button', { name: action.button, exact: true }).click()
    await expect(page.locator('.mode-panels > *')).toHaveCount(0)
    await page.evaluate(() => window.scrollTo(0, 0))
  }
}

for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`every form of the action bar opens in view and focused (${name})`, async ({ page }) => {
    test.setTimeout(360_000)
    const brandId = await makeBrand(unique(`forms-${name}`))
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
    await page.goto(`/b/${brandId}`)
    await page.locator('li.today-card').first().getByRole('link', { name: 'Look closer' }).click()
    await expect(page.getByRole('figure', { name: 'Preview of the post' })).toBeVisible()
    await checkEach(page)
    // Reject says what to do while it cannot be pressed.
    await page.getByRole('button', { name: 'Reject', exact: true }).click()
    await expect(page.getByText('Write why, then press Reject.')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Reject version/ })).toBeDisabled()
    await page.getByLabel('Why is it rejected?').fill('Off brand')
    await expect(page.getByRole('button', { name: /^Reject version/ })).toBeEnabled()
  })
}
