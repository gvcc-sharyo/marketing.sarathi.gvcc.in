import { expect, test } from '@playwright/test'
import { closeBrand, makeCustomerBrand, makePaidOrder, makeUser, signIn, unique } from './control.ts'

// A customer who has paid finds the questionnaire from Home and from the menu, answers it and starts the agents; their
// answers about the business are its facts, so Ideas and scripts writes at once instead of asking for facts first. The
// trend agent's reply is the stand-in's fixed one (decision-script.ts).
const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

test('a customer who finishes the questionnaire can ask for ideas straight away', async ({ page }) => {
  test.setTimeout(150_000)
  const email = `${unique('facts')}@e2e.test`
  const customer = await makeUser({ email, enrolled: true })
  const id = await makeCustomerBrand({
    slug: unique('facts'),
    name: 'Facts Sweets',
    services: ['seo'],
    adminEmail: email,
  })
  brands.push(id)
  await makePaidOrder(id, email)
  await signIn(page, customer)

  await page.goto(`/b/${id}`)
  await expect(page.getByText('Finish your business questionnaire')).toBeVisible()
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Questionnaire' }),
  ).toHaveAttribute('href', `/b/${id}/order/questionnaire`)
  await page.getByRole('link', { name: 'Open the questionnaire' }).click()
  await expect(page.getByRole('heading', { name: 'Tell us about your business', level: 1 })).toBeVisible()

  await page.getByLabel('What is your business called?').fill('Facts Sweets')
  await page
    .getByLabel('What do you sell, in a sentence or two?')
    .fill('Laddoos and gift boxes, made at home.')
  await page.getByRole('button', { name: 'Next: Website and products' }).click()
  await page.getByLabel('What are your main products or services?').fill('Laddoos, chikki and gift boxes.')
  await page.getByRole('button', { name: 'Next: Who to reach' }).click()
  await page.getByLabel('Who is your ideal customer?').fill('Families in Pune who send festival gifts.')
  await page.getByLabel('Which places do you serve?').fill('Pune')
  await page.getByRole('button', { name: 'Start my agents' }).click()
  await page.waitForURL(`**/b/${id}/order/starting`)
  // The questionnaire is finished, so nothing says a service is waiting for it, and the next step is offered.
  await expect(page.getByText('Your questionnaire is done.')).toBeVisible()
  await expect(page.getByText('Waiting for your questionnaire')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ask for ideas or a picture post' })).toBeVisible()

  await page.goto(`/b/${id}/ideas`)
  await page.getByRole('button', { name: 'Ideas', exact: true }).click()
  await page.getByLabel('What should the ideas be about?').fill('Gift box posts for Sankranti')
  await page.getByRole('button', { name: 'Research and write' }).click()
  await expect(page.getByText('Finish your business questionnaire first')).toHaveCount(0)
  await expect(page.getByText('How we pack a gift box')).toBeVisible({ timeout: 60_000 })

  await page.goto(`/b/${id}`)
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible()
  await expect(page.getByText('Finish your business questionnaire')).toHaveCount(0)
})
