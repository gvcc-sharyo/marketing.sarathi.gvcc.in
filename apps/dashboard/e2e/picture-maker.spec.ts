import { expect, test } from '@playwright/test'
import { closeBrand, makeCustomerBrand, makePictureIdea, makeUser, signIn, unique } from './control.ts'

// The picture maker: a ready picture post is priced from Ideas and scripts, the price is approved in Approvals, and
// the platform's own code makes the post at once. It then waits for a yes in Approvals and its picture is listed
// under Content > Made with AI. The idea is seeded (the model is never called in a browser spec).
const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

test('a picture post is priced, approved and made, and waits for a yes with its picture', async ({
  page,
}) => {
  test.setTimeout(150_000)
  const email = `${unique('picture')}@e2e.test`
  const customer = await makeUser({ email, enrolled: true })
  const id = await makeCustomerBrand({
    slug: unique('picture'),
    name: 'Picture Sweets',
    services: ['seo'],
    adminEmail: email,
  })
  brands.push(id)
  const { ideaId } = await makePictureIdea(id, email)
  await signIn(page, customer)

  await page.goto(`/b/${id}/ideas?idea=${ideaId}`)
  await expect(page.getByText('A designed picture in your colours')).toBeVisible()
  await expect(page.getByText('About ₹10', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Make it: see the price' }).click()
  await expect(page.getByText('The price, ₹10, is waiting for a yes in Approvals.')).toBeVisible()

  await page.goto(`/b/${id}/inbox`)
  await expect(page.getByText('A designed picture in your colours: Gift box picture')).toBeVisible()
  await page.getByRole('button', { name: 'Approve ₹10' }).click()
  await expect(page.getByText('Made. The post is waiting for your yes in Approvals.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open the post' })).toBeVisible()

  // The post the yes made waits in Approvals like any other, listed at once without a reload, and its made picture
  // is not taken for a missing photo.
  await expect(page.getByText('Instagram post: Sankranti, made at home').first()).toBeVisible()
  await expect(page.getByText('No photo yet')).toHaveCount(0)

  await page.goto(`/b/${id}/content`)
  await page.getByRole('tab', { name: 'Made with AI (1)' }).click()
  const picture = page.getByRole('img', { name: 'A designed picture in your colours: Gift box picture' })
  await expect(picture).toBeVisible()
  await expect
    .poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0)
  await expect(page.getByRole('link', { name: 'Open the post' })).toBeVisible()

  await page.goto(`/b/${id}/ideas?idea=${ideaId}`)
  await expect(page.getByText('Made for ₹10. The post is waiting for your yes in Approvals.')).toBeVisible()
  // Made already: no fresh purchase is offered for the picture, only a clearly priced second one.
  await expect(page.getByText('Made already.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open the post' }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Make it: see the price' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Make another picture (₹10)' }).click()
  await expect(page.getByText('The price, ₹10, is waiting for a yes in Approvals.')).toBeVisible()
})
