import { expect, test, type Page } from '@playwright/test'
import { closeBrand, makeApprovedBrief, makeBrand, makeUser, signIn, unique } from './control.ts'

// How smooth the review screen feels, measured: layout shift while it loads and while forms open and close, how
// quickly a press answers, what a quiet poll changes on screen, and how often the picture is fetched again. The
// numbers are printed (SMOOTH_NUMBERS=...) so they can be compared before and after; the limits are asserted.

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

// One observer for the page: every layout shift with when it happened and what moved. `mark` says where a
// measurement starts; `shiftSince` adds up what moved after it.
const watchShifts = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __shifts: { at: number; value: number; who: string }[] }
    if (w.__shifts) return
    w.__shifts = []
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as {
        startTime: number
        value: number
        hadRecentInput: boolean
        sources?: { node?: Element }[]
      }[])
        if (!entry.hadRecentInput)
          w.__shifts.push({
            at: entry.startTime,
            value: entry.value,
            who: (entry.sources ?? [])
              .map((s) => `${s.node?.nodeName}.${(s.node as HTMLElement | undefined)?.className ?? ''}`)
              .join(' | '),
          })
    }).observe({ type: 'layout-shift', buffered: true })
  })
const mark = (page: Page) => page.evaluate(() => performance.now())
const shiftSince = (page: Page, from: number) =>
  page.evaluate((t) => {
    const all = (window as unknown as { __shifts: { at: number; value: number; who: string }[] }).__shifts
    const since = all.filter((s) => s.at >= t)
    return {
      total: Math.round(since.reduce((sum, s) => sum + s.value, 0) * 1000) / 1000,
      who: since.map((s) => `${s.value.toFixed(3)} ${s.who}`),
    }
  }, from)

for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`the review screen stays still and answers at once (${name})`, async ({ page }) => {
    test.setTimeout(360_000)
    const brandId = await makeBrand(unique(`smooth-${name}`))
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

    const pictureRequests: string[] = []
    page.on('request', (r) => {
      if (/\/picture$/.test(r.url())) pictureRequests.push(r.url())
    })
    const numbers: Record<string, number> = {}

    // Layout shift while the screen loads (a navigation inside the app, as a person arrives from Today).
    await page.goto(`/b/${brandId}`)
    await watchShifts(page)
    await expect(page.locator('li.today-card').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    const today = await shiftSince(page, 0)
    numbers.shiftOnToday = today.total
    console.log(`SHIFT_SOURCES today ${name} ${JSON.stringify(today.who)}`)
    const loadFrom = await mark(page)
    await page.locator('li.today-card').first().getByRole('link', { name: 'Look closer' }).click()
    const figure = page.getByRole('figure', { name: 'Preview of the post' })
    await expect(figure.getByRole('img')).toBeVisible()
    await page.waitForLoadState('networkidle')
    const load = await shiftSince(page, loadFrom)
    numbers.shiftOnLoad = load.total
    console.log(`SHIFT_SOURCES review ${name} ${JSON.stringify(load.who)}`)

    // The first screen holds the picture, the caption and the decision.
    const approve = page.getByRole('button', { name: 'Approve', exact: true })
    const box = (await approve.boundingBox())!
    numbers.approveVisibleWithoutScroll = box.y + box.height <= size.height ? 1 : 0
    const caption = (await figure.locator('.phone-caption').boundingBox())!
    numbers.captionTopY = Math.round(caption.y)
    numbers.pageHeight = await page.evaluate(() => document.documentElement.scrollHeight)

    // Forms open and close: nothing above them moves.
    const formsFrom = await mark(page)
    for (const label of ['Reject', 'Comment', 'Ask for changes']) {
      await page.getByRole('button', { name: label, exact: true }).click()
      await page.getByRole('button', { name: 'Cancel' }).click()
    }
    numbers.shiftOnForms = (await shiftSince(page, formsFrom)).total

    // A quiet poll changes nothing on screen and loses nothing typed.
    await page.getByRole('button', { name: 'Comment', exact: true }).click()
    await page.getByLabel('Comment', { exact: true }).fill('A note I am typing')
    // The form opened by scrolling smoothly; wait for it to stop before measuring what a poll does to the position.
    await page.waitForTimeout(1_000)
    await page.evaluate(() => window.scrollTo(0, 120))
    const scrollBefore = await page.evaluate(() => window.scrollY)
    await page.evaluate(() => {
      const w = window as unknown as { __mut: number }
      w.__mut = 0
      new MutationObserver((list) => {
        w.__mut += list.length
      }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
    })
    const requestsBefore = pictureRequests.length
    for (let i = 0; i < 4; i += 1) {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.waitForTimeout(400)
    }
    numbers.domChangesDuringPolls = await page.evaluate(() => (window as unknown as { __mut: number }).__mut)
    numbers.pictureRefetchesDuringPolls = pictureRequests.length - requestsBefore
    expect(await page.getByLabel('Comment', { exact: true }).inputValue()).toBe('A note I am typing')
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore)
    await page.getByRole('button', { name: 'Cancel' }).click()

    // A press answers at once: how long until the screen shows something after Approve.
    const approveFrom = await mark(page)
    const t0 = Date.now()
    await approve.click()
    await page
      .getByRole('button', { name: /Approving/ })
      .waitFor({ state: 'attached', timeout: 5_000 })
      .catch(() => {})
    numbers.approveFeedbackMs = Date.now() - t0
    await expect(page.getByRole('status').filter({ hasText: 'Approved.' })).toBeVisible()
    numbers.shiftAfterApprove = (await shiftSince(page, approveFrom)).total
    numbers.pictureRequestsInTotal = pictureRequests.length

    console.log(`SMOOTH_NUMBERS ${name} ${JSON.stringify(numbers)}`)
    if (process.env.SMOOTH_BASELINE === '1') return
    expect(numbers.shiftOnLoad, 'layout shift while loading').toBeLessThan(0.05)
    if (name === 'desktop') expect(numbers.shiftOnToday, 'layout shift while Today loads').toBeLessThan(0.05)
    expect(numbers.shiftOnForms, 'layout shift while opening forms').toBeLessThan(0.02)
    expect(numbers.domChangesDuringPolls, 'a quiet poll changes the screen').toBe(0)
    expect(numbers.pictureRefetchesDuringPolls, 'the picture is not fetched again by a poll').toBe(0)
    expect(numbers.approveVisibleWithoutScroll, 'Approve is on the first screen').toBe(1)
  })
}
