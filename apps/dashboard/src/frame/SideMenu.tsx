import Link from 'next/link'

export type MenuRole = 'owner' | 'brand_admin' | 'approver' | 'sales_contact' | 'viewer'

interface Entry {
  id: string
  label: string
  path: (brandId: string) => string
  roles: MenuRole[]
}

const ADMIN: MenuRole[] = ['owner', 'brand_admin']

// Phase 1 screens and who may reach them (app-flow 6). Items a role cannot use are not shown.
const MENU: Entry[] = [
  {
    id: 'home',
    label: 'Home',
    path: (b) => `/b/${b}`,
    roles: ['owner', 'brand_admin', 'approver', 'sales_contact', 'viewer'],
  },
  { id: 'brands', label: 'All brands', path: () => '/brands', roles: ['owner'] },
  { id: 'inbox', label: 'Approval inbox', path: (b) => `/b/${b}/inbox`, roles: [...ADMIN, 'approver'] },
  // Reading the plan needs view_content, which every role but the sales contact holds.
  {
    id: 'content',
    label: 'Content',
    path: (b) => `/b/${b}/content`,
    roles: ['owner', 'brand_admin', 'approver', 'viewer'],
  },
  // The week as a calendar: the same people read it as read the plan; those who may approve can stop or move a slot.
  {
    id: 'calendar',
    label: 'Calendar',
    path: (b) => `/b/${b}/calendar`,
    roles: ['owner', 'brand_admin', 'approver', 'viewer'],
  },
  // The photos posts are made from: those who edit the brand's profile.
  { id: 'photos', label: 'Photos', path: (b) => `/b/${b}/photos`, roles: ADMIN },
  // The website report: the owner and brand admin run and read it, everyone who can read the brand reads it.
  {
    id: 'search',
    label: 'Search',
    path: (b) => `/b/${b}/search`,
    roles: ['owner', 'brand_admin', 'approver', 'viewer'],
  },
  { id: 'agents', label: 'Agents', path: (b) => `/b/${b}/agents`, roles: ADMIN },
  { id: 'alerts', label: 'Alerts and incidents', path: () => '/alerts', roles: ADMIN },
  { id: 'settings', label: 'Settings', path: (b) => `/b/${b}/settings`, roles: ADMIN },
  // Onboarding needs the core permission onboard_brand, which only the platform owner holds.
  { id: 'onboarding', label: 'Onboarding', path: (b) => `/b/${b}/onboarding`, roles: ['owner'] },
]

// A prospect (a business known only by its website) has Search and Settings: everything else needs onboarding.
const PROSPECT_ENTRIES = ['search', 'settings']

export function menuFor(role: MenuRole, kind: 'customer' | 'prospect' = 'customer'): Entry[] {
  return MENU.filter(
    (entry) => entry.roles.includes(role) && (kind === 'customer' || PROSPECT_ENTRIES.includes(entry.id)),
  )
}

export function SideMenu(props: {
  brandId: string
  role: MenuRole
  kind?: 'customer' | 'prospect'
  current?: string
}) {
  return (
    <nav className="rail" aria-label="Main">
      <div className="logo">Marketing platform</div>
      <div className="railnav">
        {menuFor(props.role, props.kind).map((entry) => {
          const href = entry.path(props.brandId)
          const active = props.current === href
          return (
            <Link key={entry.id} href={href} aria-current={active ? 'page' : undefined}>
              <span>{entry.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
