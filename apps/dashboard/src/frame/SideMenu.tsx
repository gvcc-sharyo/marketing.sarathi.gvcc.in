import Link from 'next/link'
import { Fragment, type ReactNode } from 'react'

// Line icons of the final design (docs/mockups/assets/app.js), 24-unit grid.
const ICONS = {
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  inbox: '<path d="M3 13l3-8h12l3 8"/><path d="M3 13v6h18v-6h-5l-1 3H9l-1-3z"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  people:
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 3-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 5.5a3.2 3.2 0 010 6M18 14c2.2.6 3.5 2.4 3.5 5"/>',
  agents: '<rect x="5" y="7" width="14" height="11" rx="3"/><path d="M12 7V4M9 12h.01M15 12h.01M9 15.5h6"/>',
  chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16l4-5 3 3 5-7"/>',
  bell: '<path d="M6 17V11a6 6 0 0112 0v6l2 2H4z"/><path d="M10 21h4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 00-2-1.2L14.2 3h-4.4l-.4 2.6a7 7 0 00-2 1.2l-2.3-.9-2 3.4 2 1.5A7 7 0 005 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-.9c.6.5 1.3.9 2 1.2l.4 2.6h4.4l.4-2.6c.7-.3 1.4-.7 2-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 15h18M8 4v16M16 4v16"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
  megaphone:
    '<path d="M3 11v2a1 1 0 001 1h2l5 4V6L6 10H4a1 1 0 00-1 1z"/><path d="M15 8.5a4.5 4.5 0 010 7"/><path d="M18 6a8 8 0 010 12"/>',
} as const
type IconName = keyof typeof ICONS

function Icon({ name }: { name: IconName }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  )
}

export type MenuRole = 'owner' | 'brand_admin' | 'approver' | 'sales_contact' | 'viewer'

interface Entry {
  id: string
  label: string
  path: (brandId: string) => string
  roles: MenuRole[]
  icon: IconName
  // A heading shown above this entry (the customer menu is in groups).
  group?: string
}

const ADMIN: MenuRole[] = ['owner', 'brand_admin']

// Phase 1 screens and who may reach them (app-flow 6). Items a role cannot use are not shown.
const MENU: Entry[] = [
  {
    id: 'home',
    icon: 'home',
    label: 'Home',
    path: (b) => `/b/${b}`,
    roles: ['owner', 'brand_admin', 'approver', 'sales_contact', 'viewer'],
  },
  {
    id: 'inbox',
    icon: 'inbox',
    label: 'Approval inbox',
    path: (b) => `/b/${b}/inbox`,
    roles: [...ADMIN, 'approver'],
  },
  // Reading the plan needs view_content, which every role but the sales contact holds.
  {
    id: 'content',
    icon: 'film',
    label: 'Content',
    path: (b) => `/b/${b}/content`,
    roles: ['owner', 'brand_admin', 'approver', 'viewer'],
  },
  // The week as a calendar: the same people read it as read the plan; those who may approve can stop or move a slot.
  {
    id: 'calendar',
    icon: 'cal',
    label: 'Calendar',
    path: (b) => `/b/${b}/calendar`,
    roles: ['owner', 'brand_admin', 'approver', 'viewer'],
  },
  // The photos posts are made from: those who edit the brand's profile.
  { id: 'photos', icon: 'image', label: 'Photos', path: (b) => `/b/${b}/photos`, roles: ADMIN },
  // The website report: the owner and brand admin run and read it, everyone who can read the brand reads it.
  {
    id: 'search',
    icon: 'search',
    label: 'Search',
    path: (b) => `/b/${b}/reports`,
    roles: ['owner', 'brand_admin', 'approver', 'viewer'],
  },
  { id: 'agents', icon: 'agents', label: 'Agents', path: (b) => `/b/${b}/agents`, roles: ADMIN },
  { id: 'alerts', icon: 'bell', label: 'Alerts and incidents', path: () => '/alerts', roles: ADMIN },
  { id: 'settings', icon: 'gear', label: 'Settings', path: (b) => `/b/${b}/settings`, roles: ADMIN },
  // Onboarding needs the core permission onboard_brand, which only the platform owner holds.
  {
    id: 'onboarding',
    icon: 'check',
    label: 'Onboarding',
    path: (b) => `/b/${b}/onboarding`,
    roles: ['owner'],
  },
]

// A prospect (a business known only by its website) has Search and Settings: everything else needs onboarding.
const PROSPECT_ENTRIES = ['search', 'settings']

const BRAND_ROLES: MenuRole[] = ['brand_admin', 'approver', 'viewer']

// A self-serve customer's own short menu (docs/mockups/assets/app.js): plain names, and only the screens that
// work. An entry appears only when its screen is built.
const CUSTOMER_MENU: Entry[] = [
  {
    id: 'home',
    icon: 'home',
    group: 'Overview',
    label: 'Home',
    path: (b) => `/b/${b}`,
    roles: ['brand_admin', 'approver', 'viewer', 'sales_contact'],
  },
  {
    id: 'order',
    icon: 'megaphone',
    label: 'Order a service',
    path: (b) => `/b/${b}/order`,
    roles: ['brand_admin'],
  },
  // The questionnaire a self-serve customer answers once they have paid: the facts the agents write from.
  {
    id: 'questionnaire',
    icon: 'check',
    label: 'Questionnaire',
    path: (b) => `/b/${b}/order/questionnaire`,
    roles: ['brand_admin'],
  },
  {
    id: 'inbox',
    icon: 'inbox',
    group: 'Your work',
    label: 'Approvals',
    path: (b) => `/b/${b}/inbox`,
    roles: ['brand_admin', 'approver'],
  },
  { id: 'calendar', icon: 'cal', label: 'Calendar', path: (b) => `/b/${b}/calendar`, roles: BRAND_ROLES },
  {
    id: 'campaigns',
    icon: 'megaphone',
    label: 'Campaigns',
    path: (b) => `/b/${b}/campaigns`,
    roles: BRAND_ROLES,
  },
  { id: 'content', icon: 'film', label: 'Content', path: (b) => `/b/${b}/content`, roles: BRAND_ROLES },
  {
    id: 'ideas',
    icon: 'search',
    label: 'Ideas and scripts',
    path: (b) => `/b/${b}/ideas`,
    roles: ['brand_admin', 'approver'],
  },
  {
    id: 'connect',
    icon: 'people',
    label: 'Connected accounts',
    path: (b) => `/b/${b}/accounts`,
    roles: ['brand_admin'],
  },
  {
    id: 'agents',
    icon: 'agents',
    group: 'Watch and control',
    label: 'Agents',
    path: (b) => `/b/${b}/agents`,
    roles: ['brand_admin'],
  },
  {
    id: 'spending',
    icon: 'chart',
    label: 'Spending',
    path: (b) => `/b/${b}/spending`,
    roles: ['brand_admin'],
  },
  {
    id: 'search',
    icon: 'search',
    group: 'Results',
    label: 'Reports',
    path: (b) => `/b/${b}/reports`,
    roles: BRAND_ROLES,
  },
  { id: 'account', icon: 'gear', label: 'Account', path: (b) => `/b/${b}/account`, roles: ['brand_admin'] },
]

export function menuFor(
  role: MenuRole,
  kind: 'customer' | 'prospect' = 'customer',
  selfServe = false,
  // The platform owner looking at a self-serve business as its customer sees: the customer's own menu.
  asCustomer = false,
): Entry[] {
  // The platform owner keeps the staff menu (onboarding and settings are theirs) unless they choose to look as the customer.
  if (selfServe && kind === 'customer' && (role !== 'owner' || asCustomer)) {
    const as: MenuRole = role === 'owner' ? 'brand_admin' : role
    return CUSTOMER_MENU.filter((entry) => entry.roles.includes(as))
  }
  return MENU.filter(
    (entry) => entry.roles.includes(role) && (kind === 'customer' || PROSPECT_ENTRIES.includes(entry.id)),
  )
}

export function SideMenu(props: {
  brandId: string
  role: MenuRole
  kind?: 'customer' | 'prospect'
  selfServe?: boolean
  asCustomer?: boolean
  // A number beside an entry (the posts waiting on Approvals), by entry id.
  counts?: Record<string, number>
  current?: string
  // The business the person is in, shown under the logo (a client component, so it comes in as a slot).
  picker?: ReactNode
  // Who is signed in, at the foot of the menu.
  foot?: { name: string; role: string }
  // Something under the name at the foot (the owner's switch between the customer's view and the staff view).
  footExtra?: ReactNode
}) {
  const entries = menuFor(props.role, props.kind, props.selfServe, props.asCustomer)
  // The entry the page is, or sits under: the longest address that fits. Home is above every page, so only itself.
  const home = `/b/${props.brandId}`
  const here = entries
    .map((entry) => entry.path(props.brandId))
    .filter((href) => props.current === href || (href !== home && props.current?.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0]
  return (
    <nav className="rail" aria-label="Main">
      <Link className="logo" href={`/b/${props.brandId}`} aria-label="Sarathi, back to Home">
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="2.2" />
          <path d="M12 3v6.8M12 14.2V21M3 12h6.8M14.2 12H21M5.6 5.6l4.8 4.8M13.6 13.6l4.8 4.8M18.4 5.6l-4.8 4.8M10.4 13.6l-4.8 4.8" />
        </svg>
        <span>Sarathi</span>
      </Link>
      {props.picker}
      <div className="railnav">
        {entries.map((entry) => {
          const href = entry.path(props.brandId)
          const active = href === here
          return (
            <Fragment key={entry.id}>
              {entry.group ? <div className="grp">{entry.group}</div> : null}
              <Link href={href} aria-current={active ? 'page' : undefined}>
                <Icon name={entry.icon} />
                <span>{entry.label}</span>
                {props.counts?.[entry.id] ? (
                  <span className="count" aria-label={`${props.counts[entry.id]} waiting`}>
                    {props.counts[entry.id]}
                  </span>
                ) : null}
              </Link>
            </Fragment>
          )
        })}
      </div>
      {props.foot ? (
        <div className="foot">
          <b>{props.foot.name}</b>
          {props.foot.role}
          {props.footExtra}
        </div>
      ) : null}
    </nav>
  )
}
