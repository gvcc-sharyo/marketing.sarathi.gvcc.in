// The 24 roles of the agency (PRD section 7, the trend agent added in phase 5 and the answers writer in phase 6), and what is behind each one today. Honest by design: a role is an
// AI agent only when an agent folder exists for it; a role the platform does in plain code says so; a role nobody
// has built yet says that. The screens never show a role as working when nothing is behind it.
import type { Agent } from './Agents'

export type RoleStatus = 'ai' | 'platform' | 'planned'

export interface Role {
  id: string
  // The name on the staff screen (the PRD's name).
  name: string
  // The name a customer sees.
  customerName: string
  group: string
  // What the role does, in plain words (both screens).
  does: string
  status: RoleStatus
  // Agent folders (agents/<name>/) that do this role's AI work; empty unless the status is 'ai'.
  agents: string[]
  // How a role that is not an AI agent is done today, or what is missing.
  how?: string
}

const STRATEGY = 'Strategy and research'
const CREATIVE = 'Creative and content'
const DIGITAL = 'Digital marketing and distribution'
const WEB = 'Web and marketing technology'

export const ROLES: Role[] = [
  {
    id: 'agency-head',
    name: 'Agency Head',
    customerName: 'Agency Head',
    group: 'Leadership',
    does: 'Plans the week and hands the work to the other agents.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: the weekly plan is built and re-planned in code, from the approved strategy.',
  },
  {
    id: 'strategist',
    name: 'Marketing and Brand Strategist',
    customerName: 'Strategist',
    group: STRATEGY,
    does: 'Puts the open choices to you, proposes the facts and rules you confirm, and writes the strategy brief.',
    status: 'ai',
    agents: ['brief_choices', 'facts_rules', 'strategist'],
  },
  {
    id: 'market-research',
    name: 'Market Research and Consumer Insights',
    customerName: 'Market Research',
    group: STRATEGY,
    does: 'Reads your website and the web, and asks you only what it could not find out.',
    status: 'ai',
    agents: ['questionnaire', 'research', 'research_merge'],
  },
  {
    id: 'trend-scout',
    name: 'Trend Scout',
    customerName: 'Trend Scout',
    group: STRATEGY,
    does: 'Looks at what is current in your field and writes post ideas, video scripts and ad words for you to read before anything is made.',
    status: 'ai',
    agents: ['trend'],
  },
  {
    id: 'creative-director',
    name: 'Creative Director',
    customerName: 'Creative Director',
    group: CREATIVE,
    does: 'Sets the creative idea and picks the best version of each post.',
    status: 'ai',
    agents: ['creative_director'],
  },
  {
    id: 'art-director',
    name: 'Art Director and Senior Designer',
    customerName: 'Art Director',
    group: CREATIVE,
    does: 'Chooses the layout and look of each post.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: a post has a set of layouts and backgrounds to choose from, per brand colours.',
  },
  {
    id: 'graphic-designer',
    name: 'Graphic Designer',
    customerName: 'Graphic Designer',
    group: CREATIVE,
    does: 'Makes the finished picture of each post.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: pictures are built from templates and your photos. AI-made pictures are not built.',
  },
  {
    id: 'copywriter',
    name: 'Copywriter and Content Manager',
    customerName: 'Copywriter',
    group: CREATIVE,
    does: 'Writes your posts and captions.',
    status: 'ai',
    agents: ['copywriter'],
  },
  {
    id: 'photographer',
    name: 'Photographer',
    customerName: 'Photographer',
    group: CREATIVE,
    does: 'Keeps your photos and picks the right one for each post.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: a photo library from your uploads and website. AI images and shot lists are not built.',
  },
  {
    id: 'videographer',
    name: 'Videographer and Video Editor',
    customerName: 'Video Editor',
    group: CREATIVE,
    does: 'Cuts short videos from your footage.',
    status: 'planned',
    agents: [],
    how: 'Not built. You can attach your own finished video to a post today.',
  },
  {
    id: 'animator',
    name: 'Animator and Motion Graphics',
    customerName: 'Animator',
    group: CREATIVE,
    does: 'Adds motion to approved graphics.',
    status: 'planned',
    agents: [],
    how: 'Not built.',
  },
  {
    id: 'performance-marketing',
    name: 'Performance Marketing',
    customerName: 'Performance Marketing',
    group: DIGITAL,
    does: 'Plans and runs paid ads inside the limit you approve.',
    status: 'planned',
    agents: [],
    how: 'Not built. Ads come after the pilot.',
  },
  {
    id: 'social-media',
    name: 'Social Media Manager',
    customerName: 'Social Media Manager',
    group: DIGITAL,
    does: 'Keeps the content calendar and hands each approved post over for posting.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: the calendar, and a hand-off with the post and picture ready to post by hand. Posting by itself is paused.',
  },
  {
    id: 'seo',
    name: 'SEO Specialist',
    customerName: 'SEO Specialist',
    group: DIGITAL,
    does: 'Checks your website and how AI answers name you.',
    status: 'ai',
    agents: ['report_explain', 'report_probe', 'report_questions'],
  },
  {
    id: 'aeo',
    name: 'AEO Specialist',
    customerName: 'Answers Writer',
    group: DIGITAL,
    does: 'Writes short answers from your confirmed facts in a form AI assistants can quote, and suggests where to be named on other sites. You approve everything and post it yourself.',
    status: 'ai',
    agents: ['aeo'],
  },
  {
    id: 'email-crm',
    name: 'Email Marketing and CRM',
    customerName: 'Email Marketing',
    group: DIGITAL,
    does: 'Writes and sends email to leads and customers.',
    status: 'planned',
    agents: [],
    how: 'Not built. Email comes after the pilot.',
  },
  {
    id: 'influencer',
    name: 'Influencer and Community',
    customerName: 'Community Manager',
    group: DIGITAL,
    does: 'Replies to comments and finds creators to work with.',
    status: 'planned',
    agents: [],
    how: 'Not built. It comes after the pilot.',
  },
  {
    id: 'ui-ux',
    name: 'UI/UX Designer',
    customerName: 'UI/UX Designer',
    group: WEB,
    does: 'Designs landing pages.',
    status: 'planned',
    agents: [],
    how: 'Not built. Landing pages come after the pilot.',
  },
  {
    id: 'web-developer',
    name: 'Web Developer',
    customerName: 'Web Developer',
    group: WEB,
    does: 'Builds and updates landing pages.',
    status: 'planned',
    agents: [],
    how: 'Not built. Landing pages come after the pilot.',
  },
  {
    id: 'automation',
    name: 'Marketing Automation and Technical',
    customerName: 'Marketing Automation',
    group: WEB,
    does: 'Runs the scheduled work, keeps your connections healthy and raises alerts.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: the work queue, the daily duties and the alerts.',
  },
  {
    id: 'data-analyst',
    name: 'Marketing Data Analyst',
    customerName: 'Data Analyst',
    group: 'Analytics and optimisation',
    does: 'Builds your reports.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: results screens and the website report as a PDF. Weekly and monthly reports are not built.',
  },
  {
    id: 'tracking-cro',
    name: 'Tracking and Conversion Optimisation',
    customerName: 'Tracking and Conversion',
    group: 'Analytics and optimisation',
    does: 'Checks that leads and sources are recorded, and tests pages.',
    status: 'planned',
    agents: [],
    how: 'Not built. It needs landing pages first.',
  },
  {
    id: 'finance',
    name: 'Finance and Administration',
    customerName: 'Finance',
    group: 'Finance, administration and legal',
    does: 'Tracks what the agents and tools cost against your limits.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: every model call is costed and totalled. Customer billing is not built.',
  },
  {
    id: 'legal',
    name: 'Legal and Contracts',
    customerName: 'Compliance and Legal',
    group: 'Finance, administration and legal',
    does: 'Holds a post that promises too much or breaks a rule you set.',
    status: 'platform',
    agents: [],
    how: 'Done by the platform: every post is checked in code for forbidden claims and your rules before anyone sees it. Contracts are not built.',
  },
]

export const GROUPS: string[] = [...new Set(ROLES.map((r) => r.group))]

export function rosterCounts(): Record<RoleStatus, number> {
  const counts: Record<RoleStatus, number> = { ai: 0, platform: 0, planned: 0 }
  for (const role of ROLES) counts[role.status] += 1
  return counts
}

export type RowState = 'running' | 'blocked' | 'idle' | 'no_version' | 'built_in' | 'not_built'

export interface RosterRow {
  role: Role
  state: RowState
  // "research v2, research_merge v1": the live versions behind an AI role.
  versions: string
  costInrMicros: bigint
  costUsdMicros: bigint
}

const SEVERITY: Record<'running' | 'blocked' | 'idle', number> = { idle: 0, running: 1, blocked: 2 }

// Every role, in the PRD's order, with the live agents behind it added up: the worst state wins, the cost is the sum.
export function rosterRows(agents: Agent[]): RosterRow[] {
  return ROLES.map((role) => {
    if (role.status === 'platform')
      return { role, state: 'built_in', versions: '', costInrMicros: 0n, costUsdMicros: 0n }
    if (role.status === 'planned')
      return { role, state: 'not_built', versions: '', costInrMicros: 0n, costUsdMicros: 0n }
    const mine = agents.filter((a) => role.agents.includes(a.agent))
    if (mine.length === 0)
      return { role, state: 'no_version', versions: '', costInrMicros: 0n, costUsdMicros: 0n }
    let state: 'running' | 'blocked' | 'idle' = 'idle'
    let cost = 0n
    let usd = 0n
    for (const a of mine) {
      if (SEVERITY[a.state] > SEVERITY[state]) state = a.state
      cost += BigInt(a.costThisMonth.inrMicros)
      usd += BigInt(a.costThisMonth.usdMicros)
    }
    const versions = [...mine]
      .sort((x, y) => x.agent.localeCompare(y.agent))
      .map((a) => `${a.agent} v${a.version}`)
      .join(', ')
    return { role, state, versions, costInrMicros: cost, costUsdMicros: usd }
  })
}
