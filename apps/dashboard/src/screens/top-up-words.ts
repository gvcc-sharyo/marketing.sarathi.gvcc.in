// The words of the top up screen. The picture price is the server's (estimates/prices.ts, PHOTO_PRICE_INR); a test
// there keeps the two equal.
export const PHOTO_PRICE_INR = 10
export const aboutPictures = (n: number): string => `About ${n.toLocaleString('en-IN')} pictures`
export const addedLine = (amount: string): string => `${amount} added to your AI credit.`
export const waitingLine = (count: number, amount: string): string =>
  `${count} waiting for your yes, ${amount}.`

// The month's limit is a second cap: a top up adds credit and leaves the limit as it was.
export const monthLimitLine = (limit: string, left: string) =>
  `Your monthly limit for AI is ${limit}, with ${left} left this month. A top up does not change it. Raising it is free, on`
