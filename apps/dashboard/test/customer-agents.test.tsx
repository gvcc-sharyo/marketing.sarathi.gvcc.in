// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { customerAgent } from '../src/screens/customer-agent-words'
import { CustomerAgents } from '../src/screens/CustomerAgents'
import { Dom, ME, T, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/agents',
}))

const cost = (inr: string) => ({ usdMicros: '0', inrMicros: inr })
const agent = (name: string, state: 'running' | 'blocked' | 'idle', inr = '0') => ({
  agent: name,
  version: 1,
  model: 'm',
  effort: 'low',
  state,
  costThisMonth: cost(inr),
})
const agentsReply = (over: Record<string, 'running' | 'blocked' | 'idle'> = {}) => ({
  items: [
    agent('copywriter', over.copywriter ?? 'idle', '115000000'),
    agent('report_explain', over.report_explain ?? 'idle', '10000000'),
    agent('report_probe', over.report_probe ?? 'idle', '20000000'),
    agent('report_questions', over.report_questions ?? 'idle', '5000000'),
    agent('research', over.research ?? 'idle', '82000000'),
    agent('research_merge', over.research_merge ?? 'running', '0'),
    agent('summary', 'idle', '999000000'),
  ],
})
const runs = {
  items: [
    {
      id: '9c000000-0000-4000-8000-000000000001',
      agent: 'copywriter',
      state: 'succeeded',
      startedByKind: 'system',
      startedAt: T,
      finishedAt: T,
      cost: cost('1000000'),
    },
    {
      id: '9c000000-0000-4000-8000-000000000002',
      agent: 'summary',
      state: 'succeeded',
      startedByKind: 'system',
      startedAt: T,
      finishedAt: T,
      cost: cost('0'),
    },
  ],
  nextCursor: null,
}
const switches = (list: Array<{ scope: 'brand' | 'agent'; target: string | null }> = []) => ({
  switches: list.map((s, i) => ({
    id: `a1000000-0000-4000-8000-00000000000${i + 1}`,
    scope: s.scope,
    target: s.target,
    active: true,
    setBy: ME,
    setAt: T,
  })),
  shadowMode: false,
})
const setReply = (scope: 'brand' | 'agent', target: string | null) => ({
  switch: { ...switches([{ scope, target }]).switches[0] },
  held: 1,
  created: true,
})

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

describe('the agents, named for a customer', () => {
  it('hides the helper agent and names each agent by the role it does', () => {
    expect(customerAgent('summary')).toBeNull()
    expect(customerAgent('report_probe')?.name).toBe('SEO Specialist')
    expect(customerAgent('report_explain')?.name).toBe('SEO Specialist')
    expect(customerAgent('research')?.name).toBe('Market Research')
    expect(customerAgent('questionnaire')?.name).toBe('Market Research')
    expect(customerAgent('facts_rules')?.name).toBe('Compliance and Legal')
    expect(customerAgent('copywriter')?.name).toBe('Copywriter')
    expect(customerAgent('some_new_agent')?.name).toBe('Some new agent')
  })
})

describe('the customer agents screen', () => {
  const mount = async (
    replies = [agentsReply(), runs, switches()],
    role: 'brand_admin' | 'approver' = 'brand_admin',
  ) => {
    for (const r of replies) dom.replies.push({ status: 200, body: r })
    await dom.mount(<CustomerAgents brandId={brandId} />, sessionAs(role))
  }

  it('lists one row per named agent with its state and this month’s work, and never the helper', async () => {
    await mount()
    const text = dom.text()
    expect(text).toContain('Copywriter')
    expect(text).toContain('Market Research')
    expect(text.match(/SEO Specialist/g)).toHaveLength(1)
    expect(text).not.toContain('Summary')
    expect(text).toContain('Working')
    expect(text).toContain('₹115')
    // the three website agents are added up: 10 + 20 + 5
    expect(text).toContain('₹35')
    expect(text).toContain('Included in your fee')
    expect(text).toContain('What happened recently')
  })

  it('shows the whole agency: AI agents, what the platform does itself, and what is not built yet', async () => {
    await mount()
    const text = dom.text()
    expect(text).toContain('22 roles in your agency: 6 AI agents, 8 built into the platform, 8 coming soon.')
    expect(text).toContain('Working for you')
    expect(text).toContain('Built into your plan')
    expect(text).toContain('Coming soon')
    for (const name of [
      'Agency Head',
      'Photographer',
      'Performance Marketing',
      'Email Marketing',
      'Web Developer',
    ]) {
      expect(text).toContain(name)
    }
    // an AI role with no live version yet is shown as not started, never as working
    expect(text).toContain('Not started yet')
    // only the roles with a live agent can be paused: three here
    expect(dom.buttons('Pause')).toHaveLength(3)
  })

  it('pauses one agent with the person’s own code, then reads the screen again', async () => {
    await mount()
    await dom.click('Pause', 1)
    expect(dom.text()).toContain('Pause the Copywriter')
    dom.type('agent-code-code', '123456')
    dom.replies.push(
      { status: 200, body: setReply('agent', 'copywriter') },
      { status: 200, body: agentsReply({ copywriter: 'blocked' }) },
      { status: 200, body: runs },
      { status: 200, body: switches([{ scope: 'agent', target: 'copywriter' }]) },
    )
    await dom.submit('Pause the Copywriter')
    const post = dom.calls.find((c) => c.method === 'POST')!
    expect(post.url).toContain('/kill-switch')
    expect(post.body).toEqual({ scope: 'agent', target: 'copywriter', code: '123456' })
    expect(dom.text()).toContain('Paused by you')
  })

  it('pauses the three website agents together with one code', async () => {
    await mount()
    await dom.click('Pause', 2)
    dom.type('agent-code-code', '654321')
    dom.replies.push(
      { status: 200, body: setReply('agent', 'report_explain') },
      { status: 200, body: setReply('agent', 'report_probe') },
      { status: 200, body: setReply('agent', 'report_questions') },
    )
    await dom.submit('Pause the SEO Specialist')
    const posts = dom.calls.filter((c) => c.method === 'POST').map((c) => c.body)
    expect(posts).toEqual([
      { scope: 'agent', target: 'report_explain', code: '654321' },
      { scope: 'agent', target: 'report_probe', code: '654321' },
      { scope: 'agent', target: 'report_questions', code: '654321' },
    ])
  })

  it('asks before stopping everything, and says what stops, what is kept and what is charged', async () => {
    await mount()
    await dom.click('Stop everything')
    const text = dom.text()
    expect(text).toContain('Stops now: all agents')
    expect(text).toContain('Kept: your plan, your answers, your uploads and everything made so far.')
    expect(text).toContain('Charged: nothing more.')
    dom.type('stop-code-code', '111222')
    dom.replies.push({ status: 200, body: setReply('brand', null) })
    await dom.submit('Stop everything now')
    const post = dom.calls.find((c) => c.method === 'POST')!
    expect(post.body).toEqual({ scope: 'brand', code: '111222' })
  })

  it('shows Start again when everything is stopped, and releases with a code', async () => {
    await mount([agentsReply({ copywriter: 'blocked' }), runs, switches([{ scope: 'brand', target: null }])])
    expect(dom.text()).toContain('You stopped everything')
    await dom.click('Start again')
    dom.type('start-code-code', '999888')
    dom.replies.push({ status: 200, body: { released: true, unheld: 3 } })
    await dom.submit('Start everything again')
    const post = dom.calls.find((c) => c.method === 'POST')!
    expect(post.url).toContain('/kill-switch/release')
    expect(post.body).toEqual({ scope: 'brand', code: '999888' })
  })

  it('says a wrong code is wrong, in plain words', async () => {
    await mount()
    await dom.click('Pause', 1)
    dom.type('agent-code-code', '000000')
    dom.replies.push({ status: 403, body: { error: { code: 'second_factor_invalid', message: 'x' } } })
    await dom.submit('Pause the Copywriter')
    expect(dom.text()).toContain('The code is not right')
  })

  it('is for the person who manages the business only', async () => {
    await dom.mount(<CustomerAgents brandId={brandId} />, sessionAs('approver'))
    expect(dom.text()).toContain('Only the person who manages this business can see the agents.')
    expect(dom.calls).toHaveLength(0)
  })
})
