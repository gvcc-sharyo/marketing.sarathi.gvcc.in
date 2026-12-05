import { test } from '@playwright/test'
import { closeBrand } from './control.ts'
import { approvalJourney } from './approval-journey.ts'

// Posts left waiting would turn overdue when a later spec moves the clock (see overdue.spec.ts): a closed brand
// raises none.
const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

// Milestone 14 on a desk: colours, Today, approve and undo, edit and re-check, bulk, the calendar.
test('the approval journey: Today, undo, edit, bulk and the calendar', async ({ page, browser }) => {
  test.setTimeout(360_000)
  await approvalJourney(page, browser, (id) => brands.push(id), false)
})
