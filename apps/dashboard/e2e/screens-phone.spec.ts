import { expect, test, type Page, type Locator } from '@playwright/test'
import {
  makeCustomerBrand,
  makeItem,
  makePictureIdea,
  makeUser,
  signIn,
  unique,
  makePaidOrder,
} from './control.ts'

// Every screen a visitor or a customer can reach is no wider than a phone. Long names and addresses are used, as a
// real business has them. The other phone specs walk journeys; this one only opens each screen and measures it.

// What sticks out past the right edge, outermost first, leaving out what sits inside its own sideways-scrolling box.
function spills(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const name = (element: Element) =>
      `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''} "${(element.textContent ?? '').trim().slice(0, 40)}"`
    const contained = (element: Element) => {
      for (let at = element.parentElement; at; at = at.parentElement) {
        const overflow = getComputedStyle(at).overflowX
        if (overflow !== 'visible' && at.getBoundingClientRect().right <= width + 1) return true
      }
      return false
    }
    const out = Array.from(document.body.querySelectorAll('*')).filter(
      (element) => element.getBoundingClientRect().right > width + 1 && !contained(element),
    )
    return out
      .filter((element) => !out.includes(element.parentElement!))
      .slice(0, 4)
      .map(name)
    if (out.length === 0) return out
    // The innermost parts that cannot be made as narrow as the screen: the ones to fix.
    const tooWide = Array.from(document.body.querySelectorAll<HTMLElement>('main *')).filter((element) => {
      const before = element.style.width
      element.style.width = 'min-content'
      const narrowest = element.getBoundingClientRect().width
      element.style.width = before
      return narrowest > width - 32
    })
    const causes = tooWide
      .filter((element) => !tooWide.some((other) => other !== element && element.contains(other)))
      .slice(0, 3)
      .map((element) => `cannot shrink: ${name(element)}`)
    return [...out, ...causes]
  })
}

async function sweep(page: Page, paths: string[], found: string[]) {
  for (const path of paths) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    const name = path.replace(/[0-9a-f-]{36}/g, 'id').replace(/\W+/g, '_') || 'home'
    // A phone browser that finds the page too wide zooms out, so the window itself grows.
    const wide = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, window.innerWidth))
    const out = await spills(page)
    if (wide <= page.viewportSize()!.width && out.length === 0) continue
    found.push(`${path} (${wide}px) ${out.join(' | ')}`)
    await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
  }
}

test('every screen fits a phone', async ({ page }) => {
  test.setTimeout(420_000)
  const found: string[] = []
  await sweep(
    page,
    ['/', '/contact', '/free-check', '/privacy', '/refunds', '/terms', '/sign-up', '/sign-in'],
    found,
  )

  const email = `${unique('proprietor.of.a.long.business.name')}@e2e.test`
  const customer = await makeUser({ email, enrolled: true })
  const brandId = await makeCustomerBrand({
    slug: unique('greenleaf'),
    name: 'Greenleaf Foods and Household Products Private Limited',
    services: ['seo', 'geo', 'linkedin'],
    adminEmail: email,
  })
  await makePictureIdea(brandId, email)
  const { itemId } = await makeItem(brandId, 'Sankranti gift boxes, packed by hand in our own kitchen')
  await signIn(page, customer)

  const at = (rest: string) => `/b/${brandId}${rest}`
  await sweep(
    page,
    [
      '/businesses',
      '/businesses/new',
      '/check-website',
      at(''),
      at('/account'),
      at('/accounts'),
      at('/agents'),
      at('/alerts'),
      at('/calendar'),
      at('/campaigns'),
      at('/campaigns/meta'),
      at('/content'),
      at('/ideas'),
      at('/inbox'),
      at(`/inbox/${itemId}`),
      at('/order'),
      at('/order/platforms'),
      at('/order/content'),
      at('/order/pay'),
      at('/order/welcome'),
      at('/order/questionnaire'),
      at('/order/starting'),
      at('/photos'),
      at('/reports'),
      at('/reports/month'),
      at('/spending'),
      at('/settings'),
      at('/settings/approvals'),
      at('/settings/safety'),
      at('/settings/users'),
      at('/settings/audit'),
    ],
    found,
  )

  // The idea opened, which is where its script and its prices are.
  await page.goto(at('/ideas'))
  const read = page.getByRole('button', { name: /^Read/ }).first()
  if (
    await read.tap({ timeout: 10_000 }).then(
      () => false,
      () => true,
    )
  )
    found.push('idea: the Read button cannot be tapped')
  await page.waitForLoadState('networkidle')
  const out = await spills(page)
  if (out.length > 0) {
    found.push(`idea open: ${out.join(' | ')}`)
    await page.screenshot({ path: test.info().outputPath('idea_open.png'), fullPage: true })
  }

  expect(found).toEqual([])
})

// Nothing sticks out on these, and yet they could not be read: the width check does not see that.
test('a short page keeps the menu strip small, and a card keeps its words together', async ({ page }) => {
  const email = `${unique('short')}@e2e.test`
  const customer = await makeUser({ email, enrolled: true })
  const brandId = await makeCustomerBrand({
    slug: unique('short'),
    name: 'Greenleaf Organics',
    services: ['seo', 'geo'],
    adminEmail: email,
  })
  await signIn(page, customer)

  await page.goto(`/b/${brandId}/reports`)
  await page.waitForLoadState('networkidle')
  const rail = await page.locator('.rail').boundingBox()
  expect(rail!.height).toBeLessThan(130)

  await page.goto('/businesses')
  await page.waitForLoadState('networkidle')
  const words = await page.locator('.wrap-row .grow').first().boundingBox()
  expect(words!.width).toBeGreaterThan(200)
})

// A table wider than a phone scrolls sideways inside its box, so the width check passes while the button of a row
// sits off the screen. And questions must not run into each other.
test('a row’s button is on the screen, and each question stands apart', async ({ page }) => {
  const email = `${unique('rows')}@e2e.test`
  const customer = await makeUser({ email, enrolled: true })
  const brandId = await makeCustomerBrand({
    slug: unique('rows'),
    name: 'Greenleaf Organics',
    services: ['seo', 'meta'],
    adminEmail: email,
  })
  await makePaidOrder(brandId, email)
  await makePictureIdea(brandId, email)
  await signIn(page, customer)
  const onScreen = async (button: Locator) => {
    await expect(button).toBeVisible()
    const box = (await button.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  }

  await page.goto(`/b/${brandId}/campaigns`)
  await onScreen(page.getByRole('link', { name: 'Connect', exact: true }))

  await page.goto(`/b/${brandId}/ideas`)
  await onScreen(page.getByRole('button', { name: /^Read: / }))

  await page.goto(`/b/${brandId}/order/questionnaire`)
  const questions = page.locator('.q')
  await expect(questions.nth(1)).toBeVisible()
  const first = (await questions.nth(0).locator('.why').boundingBox())!
  const second = (await questions.nth(1).locator('label').first().boundingBox())!
  expect(second.y - (first.y + first.height)).toBeGreaterThanOrEqual(12)
})
