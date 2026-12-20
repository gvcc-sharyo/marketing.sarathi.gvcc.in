import { expect, test } from '@playwright/test'
import { closeBrand, makeApprovedBrief, makeBrand, makeUser, signIn, unique } from './control.ts'

// Posts left waiting would turn overdue when a later spec moves the clock, and stop it with the overdue pop-up:
// a closed brand raises none (see overdue.spec.ts).
const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

// Milestone 13, through the screens: the platform owner plans the week for a brand whose strategy brief is
// approved, the stand-in model writes and reviews each post, one post is opened from its slot, read and
// approved, and the slot says so. The fact the posts rest on is "Open since 2019." (see control.ts).
const FACT = 'Open since 2019.'
// The stand-in strategist's cadence: Instagram twice and Facebook once a week.
const SLOTS = 3

test('the platform owner plans the week, reads a post and approves it', async ({ page }) => {
  test.setTimeout(240_000)
  const brandId = await makeBrand(unique('content'))
  brands.push(brandId)
  await makeApprovedBrief(brandId)
  const owner = await makeUser({
    email: `${unique('owner')}@e2e.test`,
    platformOwner: true,
    enrolled: true,
  })
  await signIn(page, owner)

  await page.goto(`/b/${brandId}/calendar`)
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible()
  await expect(page.getByText('Nothing is planned for this week.')).toBeVisible()

  // Plan the week: the slots appear and are written, then wait for the owner.
  await page.getByRole('button', { name: 'Plan next week' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: `The week is planned: ${SLOTS} posts.` }),
  ).toBeVisible()
  const slots = page.locator('li.cal-slot')
  await expect(slots).toHaveCount(SLOTS)
  await expect(async () => {
    await page.reload()
    await expect(slots.filter({ hasText: 'Waiting for you' })).toHaveCount(SLOTS, { timeout: 2_000 })
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })
  await expect(slots.filter({ hasText: 'Being written' })).toHaveCount(0)

  // Pressing the button again says the week was planned, and adds nothing.
  await page.getByRole('button', { name: 'Plan next week' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'That week was already planned. Nothing new was added.' }),
  ).toBeVisible()
  await expect(slots).toHaveCount(SLOTS)
  await expect(page.getByRole('heading', { level: 2, name: /^Week of / })).toHaveCount(1)

  // The first post, from its slot: the preview, the other versions and the facts it relies on.
  const first = slots.first()
  const topic = await first.locator('b').first().innerText()
  await first.getByRole('link', { name: 'Open', exact: true }).click()
  const preview = page.getByRole('figure', { name: 'Preview of the post' })
  await expect(preview).toBeVisible()
  await expect(preview.getByText('Chosen', { exact: true })).toBeVisible()
  const picture = preview.getByRole('img')
  await expect(picture).toBeVisible()
  expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  // The other version is a tab to read (R43), with its own picture.
  await expect(
    page.getByRole('region', { name: 'The post and the other versions the writers made' }),
  ).toBeVisible()
  await page.getByRole('tab', { name: 'Version 2' }).click()
  await expect(page.getByText('Not chosen', { exact: true })).toBeVisible()
  await expect(page.getByRole('figure', { name: 'Preview of the post' }).getByRole('img')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Facts it relies on' })).toBeVisible()
  // The facts are folded under their heading until asked for.
  await page.getByRole('heading', { name: 'Facts it relies on' }).click()
  await expect(page.getByText(FACT)).toBeVisible()

  // Approve it, and the slot reads Approved while the others still wait.
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByRole('status')).toContainText('Approved.')
  await page.goto(`/b/${brandId}/calendar`)
  await expect(slots.filter({ hasText: topic }).filter({ hasText: 'Ready to post' })).toHaveCount(1)
  await expect(slots.filter({ hasText: 'Ready to post' })).toHaveCount(1)
  await expect(slots.filter({ hasText: 'Waiting for you' })).toHaveCount(SLOTS - 1)

  // The scores are numbers out of 5 on the second post, which is then asked for changes: it is written again as a
  // new version of the same post and comes back to wait for the owner.
  const second = slots.filter({ hasText: 'Waiting for you' }).first()
  const secondTopic = await second.locator('b').first().innerText()
  await second.getByRole('link', { name: 'Open', exact: true }).click()
  await page.locator('summary', { hasText: 'Checks' }).click()
  await expect(page.getByText('How clear it is')).toBeVisible()
  await expect(page.getByText('4 out of 5').first()).toBeVisible()
  await expect(page.getByText('Not applicable')).toHaveCount(0)
  await page.getByRole('button', { name: 'Ask for changes' }).click()
  await page.getByLabel('What should change?').fill('Make it shorter.')
  await page.getByRole('button', { name: 'Send the comment' }).click()
  await expect(
    page.getByRole('status').filter({
      hasText: 'The writer is working on your comment. A new version will appear here and in the inbox.',
    }),
  ).toBeVisible()
  await expect(async () => {
    await page.goto(`/b/${brandId}/calendar`)
    await expect(slots.filter({ hasText: secondTopic }).filter({ hasText: 'Waiting for you' })).toHaveCount(
      1,
      { timeout: 2_000 },
    )
  }).toPass({ timeout: 120_000, intervals: [1_000, 2_000, 3_000] })
  await slots.filter({ hasText: secondTopic }).getByRole('link', { name: 'Open', exact: true }).click()
  await expect(page.getByText(/version 2 of 2/)).toBeVisible()
})

test('planning is refused in plain words while the strategy brief is not approved', async ({ page }) => {
  const brandId = await makeBrand(unique('content-nobrief'))
  brands.push(brandId)
  const owner = await makeUser({
    email: `${unique('owner')}@e2e.test`,
    platformOwner: true,
    enrolled: true,
  })
  await signIn(page, owner)
  await page.goto(`/b/${brandId}/calendar`)
  await page.getByRole('button', { name: 'Plan next week' }).click()
  await expect(page.locator('.callout.danger[role="alert"]')).toHaveText(
    'The strategy brief is not approved yet.',
  )
  await expect(page.getByText('Nothing is planned for this week.')).toBeVisible()
})

// Planning a week again (R95 to R101): the button is there only when every slot of the week is stopped; pressing it
// writes new slots on new topics and the stopped ones stay.
test('stops every slot of the week, then plans the week again and sees new slots', async ({ page }) => {
  test.setTimeout(240_000)
  const brandId = await makeBrand(unique('content-again'))
  brands.push(brandId)
  await makeApprovedBrief(brandId)
  const owner = await makeUser({
    email: `${unique('owner')}@e2e.test`,
    platformOwner: true,
    enrolled: true,
  })
  await signIn(page, owner)
  await page.goto(`/b/${brandId}/calendar`)
  await page.getByRole('button', { name: 'Plan next week' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: `The week is planned: ${SLOTS} posts.` }),
  ).toBeVisible()

  const again = page.getByRole('button', { name: 'Plan the week again' })
  await page.goto(`/b/${brandId}/calendar`)
  const cards = page.locator('li.cal-slot')
  await expect(cards).toHaveCount(SLOTS)
  const stoppedTags = page.locator('li.cal-slot .tag', { hasText: /^Stopped$/ })
  // Slots still live: no button, on the Calendar or on Content.
  await expect(again).toHaveCount(0)
  await page.goto(`/b/${brandId}/calendar`)
  await expect(page.locator('li.cal-slot')).toHaveCount(SLOTS)
  await expect(again).toHaveCount(0)
  await page.goto(`/b/${brandId}/calendar`)

  // Stop two of the three: one live slot is enough to keep the button away.
  for (let stopped = 1; stopped <= SLOTS - 1; stopped++) {
    await page.getByRole('button', { name: 'Stop this slot' }).first().click()
    await page.getByRole('button', { name: 'Yes, stop this slot' }).click()
    await expect(stoppedTags).toHaveCount(stopped)
  }
  await expect(again).toHaveCount(0)

  // Stop the last one: now the button is there, as tall as a thumb needs.
  await page.getByRole('button', { name: 'Stop this slot' }).first().click()
  await page.getByRole('button', { name: 'Yes, stop this slot' }).click()
  await expect(stoppedTags).toHaveCount(SLOTS)
  await expect(again).toBeVisible()
  const box = await again.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  const stoppedTopics = await cards.locator('.cal-topic').allInnerTexts()

  // Plan again: three new slots, on topics that were not stopped; the stopped three stay.
  await again.click()
  await expect(
    page.getByRole('status').filter({ hasText: `The week is planned again: ${SLOTS} new posts.` }),
  ).toBeVisible()
  await expect(cards).toHaveCount(SLOTS * 2)
  await expect(stoppedTags).toHaveCount(SLOTS)
  const topics = await cards.locator('.cal-topic').allInnerTexts()
  const fresh = topics.filter((t) => !stoppedTopics.includes(t))
  expect(fresh).toHaveLength(SLOTS)
  await expect(again).toHaveCount(0)

  // Content shows all six, and no button while the new slots are live.
  await page.goto(`/b/${brandId}/calendar`)
  await expect(page.locator('li.cal-slot')).toHaveCount(SLOTS * 2)
  await expect(again).toHaveCount(0)
})
