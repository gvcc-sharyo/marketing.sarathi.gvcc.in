import { expect, test } from '@playwright/test'
import { makeCustomerBrand, makePictureIdea, makeUser, signIn, unique } from './control.ts'

// AI credit: what is left shows on Spending, and topping up adds to it.
test('a customer tops up AI credit and the balance grows', async ({ page }) => {
  const email = `${unique('topup')}@e2e.test`
  const customer = await makeUser({ email, enrolled: true })
  const brandId = await makeCustomerBrand({
    slug: unique('topup'),
    name: 'Greenleaf Organics',
    services: ['seo', 'meta'],
    adminEmail: email,
  })
  await makePictureIdea(brandId, email)
  await signIn(page, customer)

  // Razorpay loads only on a page fetched with the pay policy, so each link to Top up must load it afresh.
  const followTopUp = async () => {
    const loaded = page.waitForResponse(
      (r) => r.request().resourceType() === 'document' && r.url().endsWith('/spending/top-up'),
      { timeout: 10_000 },
    )
    await page.getByRole('link', { name: 'Top up AI credit' }).click()
    expect((await loaded).headers()['content-security-policy']).toContain(
      'frame-src https://api.razorpay.com',
    )
    await expect(page.getByRole('heading', { name: 'Top up AI credit' })).toBeVisible()
  }

  await page.goto(`/b/${brandId}/account`)
  await followTopUp()
  await page.goto(`/b/${brandId}/spending`)
  await expect(page.getByText('₹1,000 left')).toBeVisible()
  await followTopUp()

  await page.getByLabel('₹3,000').check()
  await page.getByLabel('Your state').selectOption({ label: 'Karnataka' })
  await page.getByLabel(/I accept the service terms/).check()
  const pay = page.getByRole('button', { name: 'Pay ₹3,540 (test payment)' })
  const box = (await pay.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await pay.click()

  await expect(page.getByText('₹3,000 added to your AI credit.')).toBeVisible()
  await expect(page.getByText('₹4,000 left')).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: 'Spending' }).first().click()
  await expect(page.getByText('of ₹4,000 added.')).toBeVisible()
})
