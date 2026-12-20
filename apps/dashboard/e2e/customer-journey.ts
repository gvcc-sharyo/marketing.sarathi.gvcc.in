import { expect, type Page } from '@playwright/test'
import { codeFor, expectNoHorizontalScroll, makeCustomerBrand, makeUser, signIn, unique } from './control.ts'

// A customer with two businesses (slice 2): signs in and lands on their businesses, opens one and sees its
// services, its agents in plain words and its spending, switches to the other and sees only that one's data, then
// stops everything with a fresh code and starts again. The screens are the ones the platform owner also uses,
// worded for a customer (R204 to R208). Run on a desktop and on a phone.

async function twoBusinesses() {
  const email = `${unique('customer')}@e2e.test`
  const customer = await makeUser({ email, enrolled: true })
  const green = unique('greenleaf')
  const bright = unique('brightside')
  const greenId = await makeCustomerBrand({
    slug: green,
    name: 'Greenleaf Foods',
    services: ['seo', 'linkedin'],
    adminEmail: email,
  })
  const brightId = await makeCustomerBrand({
    slug: bright,
    name: 'Brightside Dental',
    services: ['geo'],
    adminEmail: email,
  })
  return { customer, greenId, brightId }
}

export async function customerJourney(page: Page, phone: boolean) {
  const { customer, greenId, brightId } = await twoBusinesses()
  await signIn(page, customer)

  // Two businesses: the person lands on the list, each with its services.
  await expect(page.getByRole('heading', { name: 'Your businesses', level: 1 })).toBeVisible()
  await expect(page.getByText('Greenleaf Foods')).toBeVisible()
  await expect(page.getByText('Brightside Dental')).toBeVisible()
  if (phone) await expectNoHorizontalScroll(page)
  await page.getByRole('link', { name: 'Greenleaf Foods' }).first().click()

  // Home: a customer's own words, with each bought service and its state.
  await expect(page).toHaveURL(new RegExp(`/b/${greenId}$`))
  await expect(page.getByRole('heading', { name: 'Your services', level: 2 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'SEO', level: 3 })).toBeVisible()
  await expect(page.getByText('LinkedIn campaigns')).toBeVisible()
  await expect(page.getByText('Working').first()).toBeVisible()
  // The business switcher in the top bar names the other business; the page itself does not.
  await expect(page.locator('#content').getByText('Brightside')).toHaveCount(0)
  if (phone) await expectNoHorizontalScroll(page)

  // Agents, in plain words, never the helper agent; Spending, with the fee and the honest not-yet rows.
  await page.goto(`/b/${greenId}/agents`)
  await expect(page.getByRole('heading', { name: 'Agents', level: 1 })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Market Research', exact: true })).toBeVisible()
  await expect(page.getByText('Summary agent')).toHaveCount(0)
  if (phone) await expectNoHorizontalScroll(page)
  await page.goto(`/b/${greenId}/spending`)
  await expect(page.getByRole('heading', { name: 'Your monthly fee', level: 2 })).toBeVisible()
  await expect(page.getByText('Not used yet').first()).toBeVisible()
  await page.goto(`/b/${greenId}/account`)
  await expect(page.getByRole('heading', { name: 'Account', level: 1 })).toBeVisible()
  await expect(page.getByText('Monthly total ₹12,000')).toBeVisible()

  // The other business has only its own service.
  await page.goto(`/b/${brightId}`)
  await expect(page.locator('#content').getByText('GEO', { exact: true })).toBeVisible()
  await expect(page.locator('#content').getByText('LinkedIn campaigns')).toHaveCount(0)

  // Stop everything and start again, each with a fresh code.
  await page.goto(`/b/${greenId}/agents`)
  await page.getByRole('button', { name: 'Stop everything', exact: true }).click()
  await expect(page.getByText('Charged: nothing more.')).toBeVisible()
  await page.locator('#stop-code-code').fill(await codeFor(customer.secret!))
  await page.getByRole('button', { name: 'Stop everything now' }).click()
  await expect(page.locator('.banner.danger')).toContainText('You stopped everything')
  await page.getByRole('button', { name: 'Start again', exact: true }).click()
  await page.locator('#start-code-code').fill(await codeFor(customer.secret!))
  await page.getByRole('button', { name: 'Start everything again' }).click()
  await expect(page.locator('.banner.danger')).toHaveCount(0)
  // The other business was never stopped.
  await page.goto(`/b/${brightId}/agents`)
  await expect(page.locator('.banner.danger')).toHaveCount(0)
}
