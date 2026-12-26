import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ROLES, rosterCounts, rosterRows } from '../src/screens/agency-roster'

const money = { usdMicros: '1000000', inrMicros: '83000000' }
const live = (agent: string, state: 'running' | 'blocked' | 'idle' = 'idle', version = 1) => ({
  agent,
  version,
  model: 'm',
  effort: 'high',
  state,
  costThisMonth: money,
})

describe('the agency roster', () => {
  it('lists the 24 roles (the 22 of the PRD, the trend scout and the answers writer), once each, in seven groups', () => {
    expect(ROLES).toHaveLength(24)
    expect(new Set(ROLES.map((r) => r.id)).size).toBe(24)
    expect(new Set(ROLES.map((r) => r.group))).toEqual(
      new Set([
        'Leadership',
        'Strategy and research',
        'Creative and content',
        'Digital marketing and distribution',
        'Web and marketing technology',
        'Analytics and optimisation',
        'Finance, administration and legal',
      ]),
    )
  })

  it('says honestly how many are AI agents, how many are built into the platform and how many are not built', () => {
    expect(rosterCounts()).toEqual({ ai: 7, platform: 9, planned: 8 })
  })

  it('gives every AI agent folder in the repository to exactly one role, except the summary helper', () => {
    const folders = readdirSync(new URL('../../../agents', import.meta.url)).filter((f) => f !== 'summary')
    const claimed = ROLES.flatMap((r) => r.agents)
    expect([...claimed].sort()).toEqual([...folders].sort())
    for (const role of ROLES) {
      if (role.status === 'ai') expect(role.agents.length).toBeGreaterThan(0)
      else expect(role.agents).toEqual([])
    }
  })

  it('puts each agent where the PRD puts its work: facts and rules with the strategist, not with legal', () => {
    const roleOf = (agent: string) => ROLES.find((r) => r.agents.includes(agent))?.id
    expect(roleOf('facts_rules')).toBe('strategist')
    expect(roleOf('brief_choices')).toBe('strategist')
    expect(roleOf('questionnaire')).toBe('market-research')
    expect(roleOf('trend')).toBe('trend-scout')
    expect(roleOf('report_probe')).toBe('seo')
    expect(ROLES.find((r) => r.id === 'legal')?.status).toBe('platform')
  })

  it('adds up the live versions of a role: the worst state wins and the cost is the sum', () => {
    const rows = rosterRows([
      live('research', 'idle', 2),
      live('research_merge', 'running', 1),
      live('copywriter'),
    ])
    const research = rows.find((r) => r.role.id === 'market-research')!
    expect(research.state).toBe('running')
    expect(research.versions).toBe('research v2, research_merge v1')
    expect(research.costInrMicros).toBe(166000000n)
    expect(research.costUsdMicros).toBe(2000000n)
    const writer = rows.find((r) => r.role.id === 'copywriter')!
    expect(writer.state).toBe('idle')
    const blocked = rosterRows([live('strategist', 'idle'), live('brief_choices', 'blocked')])
    expect(blocked.find((r) => r.role.id === 'strategist')!.state).toBe('blocked')
  })

  it('shows an AI role with no live version as waiting for its first version, and the others as they are', () => {
    const rows = rosterRows([])
    expect(rows.find((r) => r.role.id === 'copywriter')!.state).toBe('no_version')
    expect(rows.find((r) => r.role.id === 'agency-head')!.state).toBe('built_in')
    expect(rows.find((r) => r.role.id === 'performance-marketing')!.state).toBe('not_built')
  })
})
