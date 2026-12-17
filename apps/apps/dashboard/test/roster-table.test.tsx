import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RosterTable } from '../src/screens/Agents'

const money = { usdMicros: '1000000', inrMicros: '83000000' }
const live = (agent: string, version = 1) => ({
  agent,
  version,
  model: 'm',
  effort: 'high',
  state: 'idle' as const,
  costThisMonth: money,
})

describe('the staff roster of 22 roles', () => {
  const html = renderToStaticMarkup(<RosterTable agents={[live('copywriter', 6), live('research', 2)]} />)

  it('counts the roles by what is behind them', () => {
    expect(html).toContain('22 roles: 5 AI agents, 9 built into the platform, 8 not built yet.')
  })

  it('lists every role under its group, with how it is done', () => {
    expect((html.match(/<tr class="role"/g) ?? []).length).toBe(22)
    for (const group of ['Leadership', 'Strategy and research', 'Finance, administration and legal']) {
      expect(html).toContain(group)
    }
    expect(html).toContain('Copywriter and Content Manager')
    expect(html).toContain('AI agent: copywriter v6')
    expect(html).toContain('Done by the platform')
    expect(html).toContain('Not built.')
  })

  it('never shows an AI role without a live version, or a role nobody built, as running', () => {
    expect(html).toContain('No live version')
    expect(html).toContain('Not built yet')
    expect(html).toContain('Built into the platform')
    expect((html.match(/>Running</g) ?? []).length).toBe(0)
  })
})
