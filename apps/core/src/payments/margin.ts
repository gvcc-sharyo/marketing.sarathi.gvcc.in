// Nothing is sold below a 20% margin (owner, 29 Dec 2026). The margin is on the selling price before GST: what is left
// after the cost of doing the work and the payment fee. The server and people's time are not in these costs.

export const MIN_MARGIN_PERCENT = 20

// Razorpay's 2% and the GST on it, charged on the amount with our own GST in it. Assumed: check it against the first
// real settlement statement.
export const PAYMENT_FEE_PERCENT = 3

export const floorPriceInr = (costInr: number): number =>
  Math.ceil((costInr * 100) / (100 - MIN_MARGIN_PERCENT - PAYMENT_FEE_PERCENT))

// Above the rate on record, so a falling rupee does not take the margin with it.
const INR_PER_USD = 95

// The ideas and scripts requests a month allows (IDEAS_PER_MONTH; a test keeps them equal), at the dearest one seen.
export const IDEAS_COSTED = 40
const IDEAS_MONTH_USD = IDEAS_COSTED * 0.09

// The most a month of each service can cost. A search service: the monthly check at both its spending limits (Claude
// US$2.00, Gemini US$1.25) and every ideas request, counted in full for each since any one may be bought alone.
const SEARCH_MONTH_INR = Math.ceil((2 + 1.25 + IDEAS_MONTH_USD) * INR_PER_USD)
// A platform: every ideas request, and an allowance for writing the month's posts. The writing is not measured yet.
const POSTS_ALLOWANCE_INR = 500
const PLATFORM_MONTH_INR = Math.ceil(IDEAS_MONTH_USD * INR_PER_USD) + POSTS_ALLOWANCE_INR

// AI content is a credit the customer spends, so it has no cost of its own: each use is priced above its floor.
export const MONTHLY_COST_INR: Readonly<Record<string, number>> = {
  seo: SEARCH_MONTH_INR,
  aeo: SEARCH_MONTH_INR,
  geo: SEARCH_MONTH_INR,
  meta: PLATFORM_MONTH_INR,
  google: PLATFORM_MONTH_INR,
  linkedin: PLATFORM_MONTH_INR,
  x: PLATFORM_MONTH_INR,
}

// One photo made with AI (Google's Nano Banana 3, US$0.0336 a picture and a little for its thinking).
export const PHOTO_COST_INR = 4

// One 10-second Runway clip, at about US$0.50.
export const CLIP_COST_INR = 48
