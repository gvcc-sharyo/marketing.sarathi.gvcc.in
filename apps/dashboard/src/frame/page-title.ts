// The name of the screen in the top bar, after the business: "Acme Cafe / Approvals". It follows the address, and
// uses the same words as the menu.
const TITLES: Record<string, string> = {
  '': 'Home',
  order: 'Order a service',
  inbox: 'Approvals',
  calendar: 'Calendar',
  campaigns: 'Campaigns',
  content: 'Content',
  photos: 'Content',
  ideas: 'Ideas and scripts',
  accounts: 'Connected accounts',
  agents: 'Agents',
  spending: 'Spending',
  search: 'Reports',
  account: 'Account',
  settings: 'Settings',
  today: 'Today',
}

export function pageTitleFor(pathname: string): string {
  const parts = pathname
    .replace(/^\/b\/[^/]+/, '')
    .split('/')
    .filter(Boolean)
  const first = parts[0] ?? ''
  const base = TITLES[first]
  if (base === undefined)
    return first ? first.charAt(0).toUpperCase() + first.slice(1).replace(/-/g, ' ') : 'Home'
  if (first === 'inbox' && parts[1]) return 'Approvals / Review'
  if (first === 'spending' && parts[1] === 'top-up') return 'Spending / Top up AI credit'
  return base
}
