import { expect, test } from '@playwright/test'
import {
  closeBrand,
  expectNoHorizontalScroll,
  makeCustomerBrand,
  makeUser,
  signIn,
  unique,
} from './control.ts'

// Ideas and scripts and Campaigns (phase 5): the trend agent is released in the test stack, so the customer sees the
// ask form with their monthly count and nothing to read yet; Campaigns says there is nothing to list before an order is paid (the table is covered by the screen's unit tests).
// Nothing is asked here: the model is never called in a browser spec.
const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

test('a customer sees the ask form on Ideas and scripts and Campaigns before anything is bought', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const email = `${unique('ideas')}@e2e.test`
  const customer = await makeUser({ email, enrolled: true })
  const id = await makeCustomerBrand({
    slug: unique('ideas'),
    name: 'Ideas Bakery',
    services: ['seo', 'linkedin'],
    adminEmail: email,
  })
  brands.push(id)
  await signIn(page, customer)

  await page.goto(`/b/${id}/ideas`)
  await expect(page.getByRole('heading', { name: 'Ideas and scripts', level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Research and write' })).toBeVisible()
  await expect(page.getByText('0 of 40 requests used this month.')).toBeVisible()
  await page.getByRole('button', { name: 'Picture post' }).click()
  await expect(page.getByLabel('Where it will go')).toBeVisible()
  await expect(page.getByLabel('Length')).toHaveCount(0)
  await expect(page.getByLabel('What should the post be about?')).toBeVisible()

  await page.goto(`/b/${id}/campaigns`)
  await expect(page.getByRole('heading', { name: 'Campaigns', level: 1 })).toBeVisible()
  // No order is paid for this business, so there is no platform to list: the page says so and offers the order.
  await expect(page.getByText('You have no campaigns yet.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Add a platform' })).toBeVisible()
  await expectNoHorizontalScroll(page)
})
