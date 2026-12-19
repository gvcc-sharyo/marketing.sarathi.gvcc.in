import { test } from '@playwright/test'
import { customerJourney } from './customer-journey.ts'

test('a customer with two businesses reads their services, agents and spending, switches business, and stops and starts everything', async ({
  page,
}) => {
  test.setTimeout(240_000)
  await customerJourney(page, false)
})
