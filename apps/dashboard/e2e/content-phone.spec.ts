import { expect, test } from '@playwright/test'
import {
  closeBrand,
  expectNoHorizontalScroll,
  makeApprovedBrief,
  makeBrand,
  makeUser,
  signIn,
  unique,
} from './control.ts'

// Posts left waiting would turn overdue when a later spec moves the clock, and stop it with the overdue pop-up:
// a closed brand raises none (see overdue.spec.ts).
const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

// The Content screen and the review of a post on a phone (390 x 844): the Plan button is in reach, the page
// never scrolls sideways, and a post can be read and approved by touch.
test('the Content screen and a post review work on a phone', async ({ page }) => {
  test.setTimeout(240_000)
  const brandId = await makeBrand(unique('phone-content'))
  brands.push(brandId)
  await makeApprovedBrief(brandId)
  const owner = await makeUser({
    email: `${unique('owner')}@e2e.test`,
    platformOwner: true,
    enrolled: true,
  })
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 })
  await signIn(page, owner)

  await page.goto(`/b/${brandId}/calendar`)
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible()
  const plan = page.getByRole('button', { name: 'Plan next week' })
  await expect(plan).toBeInViewport()
  await expectNoHorizontalScroll(page)
  await plan.tap()
  const slots = page.locator('li.cal-slot')
  await expect(slots).toHaveCount(3)
  await expect(async () => {
    await page.reload()
    await expect(slots.filter({ hasText: 'Waiting for you' })).toHaveCount(3, { timeout: 2_000 })
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })
  // The switch's words sit beside it and above the week, never on top of it (a stray style once squeezed them).
  const label = await page.locator('label.auto-switch').boundingBox()
  const week = await page.getByRole('heading', { level: 2, name: /^Week of / }).boundingBox()
  expect(label!.width).toBeGreaterThan(300)
  expect(label!.y + label!.height).toBeLessThanOrEqual(week!.y)
  await expectNoHorizontalScroll(page)
  await page.screenshot({ path: 'test-results/content-phone.png', fullPage: true })

  await slots.first().getByRole('link', { name: 'Open', exact: true }).tap()
  const preview = page.getByRole('figure', { name: 'Preview of the post' })
  await expect(preview).toBeVisible()
  await expect(
    page.getByRole('region', { name: 'The post and the other versions the writers made' }),
  ).toBeVisible()
  await page.getByRole('tab', { name: 'Version 2' }).tap()
  await expect(page.getByText('Not chosen', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Chosen' }).tap()
  await expectNoHorizontalScroll(page)
  await page.screenshot({ path: 'test-results/review-phone.png', fullPage: true })
  await page.getByRole('button', { name: 'Approve' }).tap()
  await expect(page.getByRole('status')).toContainText('Approved.')
  await page.goto(`/b/${brandId}/calendar`)
  await expect(slots.filter({ hasText: 'Ready to post' })).toHaveCount(1)
  await expectNoHorizontalScroll(page)
})
