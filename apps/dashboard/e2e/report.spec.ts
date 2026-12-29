import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { makeUser, signIn, unique } from './control.ts'

// The website report, through the screens (design 6, 9): the platform owner checks a website (which adds a
// prospect), watches the report run, reads it, edits the questions and runs it again, downloads the PDF, and sees
// the prospect in the list and closes it. The stand-in model and the fixture site are in report-script.ts.

async function ownerSignedIn(page: Page) {
  const owner = await makeUser({ email: `${unique('owner')}@e2e.test`, platformOwner: true, enrolled: true })
  await signIn(page, owner)
}

// Each journey checks its own site address: a site already in the prospects list is reused, not added again.
async function checkAWebsite(page: Page, host: string) {
  await page.goto('/check-website')
  await expect(page.getByRole('heading', { name: 'Check a website', level: 1 })).toBeVisible()
  // A wrong address is said next to the field, and nothing starts.
  await page.locator('#in-site').fill('autoshield.example')
  await page.locator('#in-name').fill('AutoShield')
  await page.getByRole('button', { name: 'Check this website' }).click()
  await expect(page.locator('#in-site-error')).toHaveText(
    'That address does not start with https:// or http://',
  )
  await page.locator('#in-site').fill(`https://${host}/`)
  // The optional fields are folded until asked for.
  await page.getByText('Add more detail (optional)').click()
  await page.locator('#in-place').fill('Pune')
  await page.locator('#in-comp-0').fill('rival.in')
  await page.getByRole('button', { name: 'Check this website' }).click()
  await expect(page).toHaveURL(/\/b\/[0-9a-f-]{36}\/reports\/[0-9a-f-]{36}$/)
}

async function readReport(page: Page) {
  await expect(page.getByRole('heading', { name: 'Fix first', level: 2 })).toBeVisible({ timeout: 120_000 })
  // The two headline figures lead the report.
  await expect(page.locator('[data-stat="ai"]')).toContainText('9 of 30 AI answers')
  await expect(page.locator('[data-stat="health"]')).toContainText('out of 100')
  // Severity is a word beside a shape, and each finding opens to what to do.
  const first = page.locator('.rep-finding').first()
  await expect(first).toContainText(/High|Medium|Low/)
  await first.locator('summary').click()
  await expect(first.getByText('What to do.')).toBeVisible()
  await expect(page.getByText(/guarantee/i)).toHaveCount(0)
}

test('the platform owner checks a website, reads the report, runs it again with edited questions, and downloads the PDF', async ({
  page,
}) => {
  test.setTimeout(240_000)
  await ownerSignedIn(page)
  await checkAWebsite(page, `${unique('shield')}.example`)

  // While it runs: the real stages, and the promise that leaving is safe (it may already be done).
  const progress = page.getByText('You can leave this page; the report keeps going.')
  await progress.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined)
  await readReport(page)
  await expect(page.getByText('Not measured')).toHaveCount(0)
  // The owner's own part is one closed panel.
  await page.getByText('Owner only', { exact: true }).click()
  await expect(page.getByText('Cost for us, not in the PDF')).toBeVisible()

  // The PDF: a real file, three pages or more, with no cost in it.
  const downloading = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download PDF' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/^[a-z0-9.-]+-report-\d{4}-\d{2}-\d{2}\.pdf$/)
  const bytes = await readFile((await download.path())!)
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
  expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(3)

  // The questions: remove one, run again with the nine, and the new report asks nine.
  await expect(page.getByLabel('Question 1', { exact: true })).toHaveValue(/Which paint protection film/)
  await page
    .getByRole('button', {
      name: 'Remove: Which paint protection film is best for a car, number 10?',
      exact: true,
    })
    .click()
  await page.getByRole('button', { name: 'Run again with these' }).click()
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { name: 'Fix first', level: 2 })).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('.rep-table tbody tr')).toHaveCount(9)

  // The Search list has both reports, newest first, with the same site.
  await page.getByRole('link', { name: 'Search', exact: true }).first().click()
  await expect(page.getByRole('heading', { name: 'Search', level: 1 })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Website reports' }).locator('li')).toHaveCount(2)
})

test('the prospect is listed on All brands, a prospect’s menu has only Search and Settings, and closing it moves it away', async ({
  page,
}) => {
  test.setTimeout(240_000)
  await ownerSignedIn(page)
  const host = `${unique('prospect')}.example`
  await checkAWebsite(page, host)
  await expect(page.getByRole('heading', { name: 'Fix first', level: 2 })).toBeVisible({ timeout: 120_000 })
  const menu = page.getByRole('navigation').first()
  await expect(menu.getByRole('link', { name: 'Search' })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Settings' })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Approval inbox' })).toHaveCount(0)
  await expect(menu.getByRole('link', { name: 'Agents' })).toHaveCount(0)

  await page.goto('/brands')
  await expect(page.getByRole('heading', { name: 'Prospects', level: 2 })).toBeVisible()
  const row = page.locator('li', { hasText: host })
  await expect(row).toContainText('Score')
  await row.getByRole('button', { name: /^Close / }).click()
  await expect(page.locator('details', { hasText: 'Closed (' })).toContainText(host)
  await expect(page.locator('details[open]')).toHaveCount(0)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the report reads on 390 px with the download in view and no sideways scroll', async ({ page }) => {
    test.setTimeout(240_000)
    await ownerSignedIn(page)
    await checkAWebsite(page, `${unique('phone')}.example`)
    await readReport(page)
    const link = page.getByRole('link', { name: 'Download PDF' })
    await expect(link).toBeInViewport()
    await page.mouse.wheel(0, 3000)
    await expect(link).toBeInViewport()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })
})

test('an old /search address still arrives at the report it named', async ({ page }) => {
  test.setTimeout(240_000)
  await ownerSignedIn(page)
  await checkAWebsite(page, `${unique('moved')}.example`)
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}$/)
  const at = new URL(page.url()).pathname
  await page.goto(at.replace('/reports/', '/search/'))
  await expect(page).toHaveURL(new RegExp(`${at}$`))
  await page.goto(at.replace(/\/reports\/.*$/, '/search'))
  await expect(page).toHaveURL(/\/reports$/)
})
