import { test } from '@playwright/test'
import { closeBrand } from './control.ts'
import { approvalJourney } from './approval-journey.ts'

const brands: string[] = []
test.afterEach(async () => {
  for (const brandId of brands.splice(0)) await closeBrand(brandId)
})

// The same journey on a phone (390 x 844): by touch, no sideways scroll, 44 px targets.
test('the approval journey works on a phone', async ({ page, browser }) => {
  test.setTimeout(360_000)
  await approvalJourney(page, browser, (id) => brands.push(id), true)
})
