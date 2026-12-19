import { test } from '@playwright/test'
import { customerJourney } from './customer-journey.ts'

// The same journey on a phone: it works by touch and no screen scrolls sideways.
test('a customer works their businesses on a phone', async ({ page }) => {
  test.setTimeout(240_000)
  await customerJourney(page, true)
})
