// The milestone 14 journey, shared by the desktop and the phone spec: colours, plan, Today, approve and undo, edit and
// re-check, bulk approval, the calendar (states, move, stop) and the switch that turns bulk approval off. The stand-in
// model writes the posts (see decision-script.ts); nothing here calls a real model.
import { expect, type Browser, type Locator, type Page } from '@playwright/test'
import {
  expectNoHorizontalScroll,
  makeApprovedBrief,
  makeBrand,
  makeUser,
  signIn,
  unique,
} from './control.ts'

const SLOTS = 3
const WAIT = { timeout: 120_000, intervals: [1_000, 2_000, 3_000] }
export const BACKGROUND = '#112233'

// Every button, link and select inside `scope` is at least 44 px high (the touch target rule).
async function expectTouchTargets(scope: Locator): Promise<void> {
  const small = await scope.evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>('button, a.btn, select, input[type="checkbox"]'))
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({
        name: (el.innerText || el.id || el.tagName).slice(0, 40),
        h: el.getBoundingClientRect().height,
      }))
      .filter((t) => t.h < 43.5),
  )
  expect(small, 'touch targets under 44 px').toEqual([])
}

export async function approvalJourney(
  page: Page,
  browser: Browser,
  track: (brandId: string) => void,
  phone: boolean,
): Promise<void> {
  const press = (target: Locator) => (phone ? target.tap() : target.click())
  const shot = (name: string) =>
    phone ? page.screenshot({ path: `test-results/${name}-phone.png`, fullPage: true }) : Promise.resolve()
  const layout = async (scope: Locator) => {
    if (!phone) return
    await expectNoHorizontalScroll(page)
    await expectTouchTargets(scope)
  }

  const brandId = await makeBrand(unique(phone ? 'appr-phone' : 'appr'))
  track(brandId)
  await makeApprovedBrief(brandId)
  const owner = await makeUser({ email: `${unique('owner')}@e2e.test`, platformOwner: true, enrolled: true })
  await signIn(page, owner)

  // ---- brand colours: a contrast-failing set is refused in plain words, a good set is saved
  await page.goto(`/b/${brandId}/settings`)
  await expect(page.getByRole('heading', { name: 'Colours for post pictures' })).toBeVisible()
  await page.getByLabel('Background').fill('#ffffff')
  await page.getByLabel('Text').fill('#eeeeee')
  await press(page.getByRole('button', { name: 'Save colours' }))
  await expect(
    page.locator('p.errtext').filter({ hasText: 'The text would be hard to read on that background.' }),
  ).toBeVisible()
  await page.getByLabel('Background').fill(BACKGROUND)
  await page.getByLabel('Text').fill('#ffffff')
  await page.getByLabel('Accent').fill('#ff8800')
  await press(page.getByRole('button', { name: 'Save colours' }))
  await expect(
    page.getByRole('status').filter({ hasText: 'Saved. New posts use these colours.' }),
  ).toBeVisible()
  await expect(page.locator('p.errtext')).toHaveCount(0)
  await layout(page.locator('main'))

  // ---- plan the week on Content
  await page.goto(`/b/${brandId}/calendar`)
  await press(page.getByRole('button', { name: 'Plan next week' }))
  await expect(
    page.getByRole('status').filter({ hasText: `The week is planned: ${SLOTS} posts.` }),
  ).toBeVisible()
  const slots = page.locator('li.cal-slot')
  await expect(slots).toHaveCount(SLOTS)
  await expect(async () => {
    await page.reload()
    await expect(slots.filter({ hasText: 'Waiting for you' })).toHaveCount(SLOTS, { timeout: 2_000 })
  }).toPass(WAIT)

  // ---- bulk approval of posts switched off: no one-tap Approve and no Approve all, only Look closer
  const kinds = async (tick: boolean) => {
    await page.goto(`/b/${brandId}/settings/approvals`)
    const box = page.getByLabel('Social posts')
    await expect(box).toBeVisible()
    if (tick) await box.check()
    else await box.uncheck()
    await press(page.getByRole('button', { name: 'Save changes' }))
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible()
  }
  const cards = page.locator('li.today-card')
  await kinds(false)
  await page.goto(`/b/${brandId}`)
  await expect(cards).toHaveCount(SLOTS)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Approve all that passed/ })).toHaveCount(0)
  await expect(cards.getByRole('link', { name: 'Look closer' })).toHaveCount(SLOTS)
  await kinds(true)

  // ---- Home: Today shows the cards with pictures and their check results
  await page.goto(`/b/${brandId}`)
  const today = page.getByRole('region', { name: 'Today' })
  await expect(cards).toHaveCount(SLOTS)
  await expect(cards.filter({ hasText: 'Passed all checks' })).toHaveCount(SLOTS)
  // The stand-in writes the same words for every post, so a post is told apart by its item, not by its title.
  const ids = (await cards
    .getByRole('link', { name: 'Look closer' })
    .evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href.split('/').pop()!))) as string[]
  expect(new Set(ids).size).toBe(SLOTS)
  for (const picture of await cards.locator('img.today-pic').all()) {
    await expect(picture).toBeVisible()
    expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    // The picture is in the brand's colours.
    const served = await page.request.get((await picture.getAttribute('src'))!)
    expect((await served.text()).toLowerCase()).toContain(BACKGROUND)
  }
  // What the one-tap Approve covers is on the card: the whole caption and the call to action.
  await expect(cards.locator('.today-caption')).toHaveCount(SLOTS)
  await expect(cards.getByText('What the reader should do:')).toHaveCount(SLOTS)
  await layout(today)
  await shot('today')
  const [idA, idB, idC] = ids as [string, string, string]
  const card = (id: string) => page.locator(`li.today-card[data-item="${id}"]`)

  // ---- approve one, take it back, approve it again
  await press(card(idA).getByRole('button', { name: 'Approve', exact: true }))
  await expect(card(idA).getByText('Approved.')).toBeVisible()
  await press(card(idA).getByRole('button', { name: 'Undo' }))
  await expect(card(idA).getByRole('button', { name: 'Approve', exact: true })).toBeVisible()
  await expect(card(idA).getByText('Passed all checks')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(SLOTS)
  await press(card(idA).getByRole('button', { name: 'Approve', exact: true }))
  await expect(card(idA).getByText('Approved.')).toBeVisible()

  // ---- edit a post: a second call to action fails its re-check (Edit is then the main button), a clean one passes
  await press(card(idB).getByRole('link', { name: 'Look closer' }))
  await expect(page.getByRole('figure', { name: 'Preview of the post' })).toBeVisible()
  // The review has the picture in the brand's colours, the other version as a tab, and the fact with where it comes from.
  const reviewPicture = page.getByRole('figure', { name: 'Preview of the post' }).getByRole('img')
  await expect(reviewPicture).toBeVisible()
  expect(
    (await (await page.request.get((await reviewPicture.getAttribute('src'))!)).text()).toLowerCase(),
  ).toContain(BACKGROUND)
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: 'Facts it relies on' })).toBeVisible()
  await page.getByRole('heading', { name: 'Facts it relies on' }).click()
  await expect(page.getByText('Open since 2019.')).toBeVisible()
  await layout(page.locator('main'))
  await shot('review')
  const edit = page.getByRole('button', { name: 'Edit', exact: true })
  await press(edit)
  const caption = page.getByLabel('Caption')
  await caption.fill(`${await caption.inputValue()}\n\nDM us today.`)
  await press(page.getByRole('button', { name: 'Save and check again' }))
  await expect(page.getByRole('status').filter({ hasText: 'did not pass its checks' })).toBeVisible()
  await expect(page.getByText('This post did not pass its checks.')).toBeVisible()
  // The reason is told in words, not as a code.
  await expect(page.locator('.callout.danger li').first()).toHaveText(/\S{5,}/)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled()
  await expect(edit).toHaveClass(/primary/)
  await press(edit)
  await page.getByLabel('Caption').fill('Paint protection that shows the work.\n\nBook a fitting.')
  await press(page.getByRole('button', { name: 'Save and check again' }))
  await expect(page.getByText('This post did not pass its checks.')).toHaveCount(0)
  await expect(page.getByText('All passed')).toBeVisible()
  await layout(page.locator('main'))
  await press(page.getByRole('button', { name: 'Approve', exact: true }))
  await expect(page.getByRole('status')).toContainText('Approved.')

  // ---- the calendar from the item: A and B are approved, C waits; take A back from its own screen
  await page.goto(`/b/${brandId}/calendar`)
  const slot = (id: string) =>
    page.locator('li.cal-slot').filter({ has: page.locator(`a[href$="/inbox/${id}"]`) })
  await expect(page.locator('li.cal-slot')).toHaveCount(SLOTS)
  await expect(page.locator('li.cal-slot').filter({ hasText: 'Ready to post' })).toHaveCount(2)
  await expect(page.locator('li.cal-slot').filter({ hasText: 'Waiting for you' })).toHaveCount(1)
  await layout(page.locator('main'))
  await shot('calendar')
  await press(slot(idA).getByRole('link', { name: 'Open' }))
  await press(page.getByRole('button', { name: 'Undo approval' }))
  await expect(page.getByRole('status')).toContainText('Approval taken back.')

  // ---- Home: A and C passed, so one button approves both after a question that lists them
  await page.goto(`/b/${brandId}`)
  await expect(cards).toHaveCount(2)
  await press(page.getByRole('button', { name: 'Approve all that passed (2)' }))
  const ask = page.getByRole('group', { name: 'Approve all that passed' })
  await expect(ask.getByText('Approve these 2 posts?')).toBeVisible()
  await expect(ask.locator('li')).toHaveCount(2)
  await layout(ask)
  await press(ask.getByRole('button', { name: 'Yes, approve these 2' }))
  await expect(page.getByText('Everything on this list is approved.')).toBeVisible()
  await expect(cards.filter({ hasText: 'Approved.' })).toHaveCount(2)

  // ---- the calendar: all approved; move one slot to another day, stop another
  await page.goto(`/b/${brandId}/calendar`)
  await expect(page.locator('li.cal-slot').filter({ hasText: 'Ready to post' })).toHaveCount(SLOTS)
  const moving = slot(idC)
  const dayOfMoving = await moving.locator('xpath=ancestor::section[@data-day]').getAttribute('data-day')
  const picker = moving.getByLabel('Move to')
  const target = await picker.locator('option').last().getAttribute('value')
  expect(target, 'a day to move to').toBeTruthy()
  expect(target).not.toBe(dayOfMoving)
  await picker.selectOption(target!)
  await press(moving.getByRole('button', { name: 'Move', exact: true }))
  await expect(
    page
      .locator(`section[data-day="${target}"]`)
      .locator('li.cal-slot')
      .filter({ has: page.locator(`a[href$="/inbox/${idC}"]`) }),
  ).toHaveCount(1)
  await layout(page.locator('main'))

  const stopping = slot(idA)
  await press(stopping.getByRole('button', { name: 'Stop this slot' }))
  const sure = page.getByRole('group', { name: 'Stop this slot?' })
  await expect(sure.getByText('The approved post will be closed')).toBeVisible()
  await layout(sure)
  await press(sure.getByRole('button', { name: 'Yes, stop this slot' }))
  await expect(stopping.getByText('Stopped', { exact: true })).toBeVisible()
  await expect(page.locator('li.cal-slot').filter({ hasText: 'Ready to post' })).toHaveCount(2)
  await expect(stopping.getByRole('button', { name: 'Write it again' })).toBeVisible()
  await shot('calendar-stopped')
  // The stopped slot's post is closed: its screen no longer offers a decision.
  await press(stopping.getByRole('link', { name: 'Open' }))
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled()

  // ---- a viewer reads the calendar and has no buttons that change it
  const viewer = await makeUser({ email: `${unique('viewer')}@e2e.test`, role: 'viewer', brandId })
  const context = await browser.newContext({
    baseURL: `http://127.0.0.1:${process.env.E2E_PORT ?? 3410}`,
    viewport: page.viewportSize()!,
  })
  try {
    const other = await context.newPage()
    await signIn(other, viewer)
    await other.goto(`/b/${brandId}/calendar`)
    await expect(other.locator('li.cal-slot')).toHaveCount(SLOTS)
    await expect(other.locator('li.cal-slot').getByRole('button')).toHaveCount(0)
  } finally {
    await context.close()
  }
}
