'use client'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ApiError, api, apiPoll } from '../api/client'
import { agentsReply, killSwitchReply, runsReply, switchReleasedReply, switchSetReply } from '../api/schemas'
import { roleIn } from '../api/session'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { useFrame } from '../frame/frame-context'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { afterWrite, readAfterWrite } from './after-write'
import { nowLine } from './agent-now'
import { CodeForm, codeFailure } from './CodeForm'
import { ROLES, rosterCounts, type Role } from './agency-roster'
import { customerAgent } from './customer-agent-words'
import { formatRupees } from './customer-words'
import { formatTime } from './format'

// One row a customer sees: an agent by the name of its role. 'live' is an AI agent with a live version, 'waiting' an AI
// role with none yet, 'built_in' a role the platform does in code, 'coming' a role nobody has built yet.
export interface Group {
  name: string
  does: string
  kind: 'live' | 'waiting' | 'built_in' | 'coming'
  targets: string[]
  running: boolean
  paused: boolean
  inrMicros: bigint
}

const POLL_MS = 15_000

// `own` is the screen checking by itself, which must not count as the person being active.
const load = async (brandId: string, own = false) => {
  const get = <T,>(schema: Parameters<typeof apiPoll<T>>[0], path: string): Promise<T> =>
    own ? apiPoll(schema, path) : api(schema, 'GET', path)
  const [agents, runs, switches] = await Promise.all([
    get(agentsReply, `/brands/${brandId}/agents`),
    get(runsReply, `/brands/${brandId}/runs`),
    get(killSwitchReply, `/brands/${brandId}/kill-switch`),
  ])
  return { agents: agents.items, runs: runs.items, switches: switches.switches }
}
type Data = Awaited<ReturnType<typeof load>>

// Every role of the agency, one row each, in three blocks: working for the customer, built into the platform, and
// coming soon. The agents behind one role are paused and resumed together. An agent no role claims yet still shows.
export function groupAgents(data: Data): { groups: Group[]; stopped: boolean } {
  const stopped = data.switches.some((s) => s.scope === 'brand')
  const pausedTargets = new Set(data.switches.filter((s) => s.scope === 'agent').map((s) => s.target))
  const claimed = new Set(ROLES.flatMap((r) => r.agents))
  const rowOf = (name: string, does: string, kind: Group['kind'], mine: Data['agents']): Group => ({
    name,
    does,
    kind,
    targets: mine.map((a) => a.agent),
    running: mine.some((a) => a.state === 'running'),
    paused: mine.some((a) => pausedTargets.has(a.agent)),
    inrMicros: mine.reduce((sum, a) => sum + BigInt(a.costThisMonth.inrMicros), 0n),
  })
  const rows: Group[] = ROLES.map((role: Role) => {
    if (role.status === 'planned') return rowOf(role.customerName, role.does, 'coming', [])
    if (role.status === 'platform') return rowOf(role.customerName, role.does, 'built_in', [])
    const mine = data.agents.filter((a) => role.agents.includes(a.agent))
    return rowOf(role.customerName, role.does, mine.length > 0 ? 'live' : 'waiting', mine)
  })
  const extras = data.agents
    .filter((a) => a.agent !== 'summary' && !claimed.has(a.agent))
    .map((a) => {
      const known = customerAgent(a.agent)
      return rowOf(known?.name ?? a.agent, known?.does ?? '', 'live', [a])
    })
  const order = { live: 0, waiting: 1, built_in: 2, coming: 3 } as const
  return { groups: [...extras, ...rows].sort((a, b) => order[a.kind] - order[b.kind]), stopped }
}

const BLOCKS: Array<{ title: string; kinds: Group['kind'][] }> = [
  { title: 'Working for you', kinds: ['live', 'waiting'] },
  { title: 'Built into your plan', kinds: ['built_in'] },
  { title: 'Coming soon', kinds: ['coming'] },
]

type Action = { kind: 'pause' | 'resume'; group: Group } | { kind: 'stop' | 'start' }

const RUN_WORDS: Record<string, string> = {
  succeeded: 'finished',
  failed: 'could not finish',
  running: 'is working',
  created: 'was started',
  cancelled: 'was cancelled',
}

function failureText(error: unknown): string {
  const code = codeFailure(error)
  if (code) return code
  if (error instanceof ApiError && error.status === 403)
    return 'Only the person who manages this business can do this.'
  return 'That did not work. Try again.'
}

// The calendar day and the clock time in India, for "today".
const istDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const istClock = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })

function Feed<T extends { id: string; who: string; did: string; when: string }>({
  label,
  items,
}: {
  label: string
  items: T[]
}) {
  return (
    <div className="panel">
      <ul className="list" aria-label={label}>
        {items.map((item) => (
          <li key={item.id}>
            <div>
              <b>{item.who}</b> {item.did}
              <div className="muted small">{item.when}</div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

const NowLine = ({ text }: { text: string | null }) =>
  text === null ? null : <div className="muted small">{text}</div>

export function CustomerAgents({ brandId }: { brandId: string }) {
  const { session } = useShell()
  const { refreshStatus } = useFrame()
  const role = roleIn(session, brandId)
  const mayUse = role === 'brand_admin' || role === 'owner'
  const loaded = useLoad(() => (mayUse ? load(brandId) : Promise.resolve(null)), `${brandId}:${mayUse}`)
  const [data, setData] = useState<Data | null>(null)
  const [action, setAction] = useState<Action | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (loaded.state === 'ready' && loaded.data) setData(loaded.data)
  }, [loaded.state, loaded.data])

  // The screen reads again by itself while it is in sight, and says so only while that works.
  const [live, setLive] = useState(true)
  useEffect(() => {
    if (!mayUse) return
    let here = true
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      load(brandId, true).then(
        (fresh) => {
          if (!here) return
          setData(fresh)
          setLive(true)
        },
        () => {
          if (here) setLive(false)
        },
      )
    }, POLL_MS)
    return () => {
      here = false
      clearInterval(timer)
    }
  }, [brandId, mayUse])

  // The #stop link of the top bar opens the stop question at once.
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#stop') setAction({ kind: 'stop' })
  }, [])

  const run = useCallback(
    async (todo: () => Promise<void>, done: string) => {
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await todo()
      } catch (e) {
        setError(failureText(e))
        setBusy(false)
        return
      }
      const fresh = await readAfterWrite(() => load(brandId))
      if (fresh) setData(fresh)
      setNotice(afterWrite(done, fresh !== null))
      setAction(null)
      setRound((n) => n + 1)
      setBusy(false)
      await refreshStatus()
    },
    [brandId, refreshStatus],
  )

  if (!mayUse) {
    return (
      <main id="content" className="page">
        <Empty title="Only the person who manages this business can see the agents." />
      </main>
    )
  }
  if (loaded.state === 'loading' && !data) return <p className="page muted">Loading…</p>
  if (loaded.state === 'error' && !data) {
    return (
      <main id="content" className="page">
        <LoadError what="your agents" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  if (!data) return <p className="page muted">Loading…</p>
  const { groups, stopped } = groupAgents(data)
  const post = (scope: 'agent' | 'brand', target: string | null, code: string) =>
    api(switchSetReply, 'POST', `/brands/${brandId}/kill-switch`, {
      scope,
      ...(target === null ? {} : { target }),
      code,
    })
  const release = (scope: 'agent' | 'brand', target: string | null, code: string) =>
    api(switchReleasedReply, 'POST', `/brands/${brandId}/kill-switch/release`, {
      scope,
      ...(target === null ? {} : { target }),
      code,
    })
  const named = data.runs.flatMap((r) => {
    const known = customerAgent(r.agent)
    return known ? [{ run: r, id: r.id, who: known.name, did: RUN_WORDS[r.state] ?? r.state }] : []
  })
  const todays = istDay(new Date().toISOString())
  const today = named
    .filter((r) => istDay(r.run.startedAt) === todays)
    .slice(0, 8)
    .map((r) => ({ ...r, when: istClock(r.run.startedAt) }))
  const earlier = named
    .filter((r) => istDay(r.run.startedAt) !== todays)
    .slice(0, Math.max(0, 8 - today.length))
    .map((r) => ({ ...r, when: formatTime(r.run.startedAt) }))
  const total = groups.reduce((sum, g) => sum + g.inrMicros, 0n)
  const counts = rosterCounts()

  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Agents</h1>
          <p>
            What each agent does for you, and how much work it has done this month. Their work is included in
            your fee. Pause one, or stop everything at once.
          </p>
        </div>
        <div className="row">
          <span className="small sub" role="status">
            {live ? (
              <>
                <span className="dot on" /> Updating live
              </>
            ) : (
              'Not updating just now'
            )}
          </span>
          {stopped ? (
            <button className="btn primary" type="button" onClick={() => setAction({ kind: 'start' })}>
              Start again
            </button>
          ) : (
            <button className="btn danger" type="button" onClick={() => setAction({ kind: 'stop' })}>
              Stop everything
            </button>
          )}
        </div>
      </div>
      {stopped ? (
        <div className="callout warn" role="status">
          <b>You stopped everything.</b> Nothing is being worked on or published. Your plan and your data are
          kept.
        </div>
      ) : null}
      {notice ? (
        <p className="callout" role="status">
          {notice}
        </p>
      ) : null}

      <div className="panel">
        <p className="small sub" style={{ padding: '14px 20px 12px' }}>
          {`${ROLES.length} roles in your agency: ${counts.ai} AI agents, ${counts.platform} built into the platform, ${counts.planned} coming soon.`}
        </p>
        <div style={{ overflowX: 'auto' }}>
          <table className="t cards-sm">
            <thead>
              <tr>
                <th>Agent</th>
                <th>What it does</th>
                <th>State</th>
                <th className="num">Work this month</th>
                <th>
                  <span className="sr-only">Pause or resume</span>
                </th>
              </tr>
            </thead>
            {BLOCKS.map((block) => {
              const rows = groups.filter((g) => block.kinds.includes(g.kind))
              if (rows.length === 0) return null
              return (
                <tbody key={block.title}>
                  <tr className="block-head">
                    <th colSpan={5}>{block.title}</th>
                  </tr>
                  {rows.map((group) => {
                    const state =
                      stopped || group.paused
                        ? 'Paused by you'
                        : group.running
                          ? 'Working'
                          : 'Waiting for work'
                    return (
                      <tr key={group.name} className={group.kind === 'coming' ? 'paused' : undefined}>
                        <td>
                          <b>{group.name}</b>
                        </td>
                        <td>
                          {group.does}
                          {group.kind === 'live' ? (
                            <NowLine
                              text={nowLine(group.targets, data.runs, group.running, stopped || group.paused)}
                            />
                          ) : null}
                        </td>
                        <td>
                          {group.kind === 'live' ? (
                            <span className="st">
                              <span
                                className={`dot ${state === 'Working' ? 'on' : state === 'Paused by you' ? 'wait' : 'off'}`}
                              />
                              {state}
                            </span>
                          ) : group.kind === 'waiting' ? (
                            <span className="tag plain">Not started yet</span>
                          ) : group.kind === 'built_in' ? (
                            <span className="tag info">Built in</span>
                          ) : (
                            <span className="tag plain">Coming soon</span>
                          )}
                        </td>
                        <td className="num nowrap">
                          {group.kind === 'live' ? formatRupees(group.inrMicros.toString()) : ''}
                        </td>
                        <td className="nowrap">
                          {group.kind !== 'live' || stopped ? null : group.paused ? (
                            <button
                              className="btn sm"
                              type="button"
                              onClick={() => setAction({ kind: 'resume', group })}
                            >
                              Resume
                            </button>
                          ) : (
                            <button
                              className="btn sm"
                              type="button"
                              onClick={() => setAction({ kind: 'pause', group })}
                            >
                              Pause
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              )
            })}
            <tfoot>
              <tr>
                <td colSpan={3} className="strong" style={{ padding: '12px 16px' }}>
                  All agents this month. Included in your fee, never charged again.
                </td>
                <td className="num strong">{formatRupees(total.toString())}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {action?.kind === 'pause' ? (
        <CodeForm
          key={`pause-${round}`}
          id="agent-code"
          title={`Pause the ${action.group.name}`}
          explain={`Nothing new is started by the ${action.group.name} until you resume it. Other agents carry on.`}
          submitLabel={`Pause the ${action.group.name}`}
          busy={busy}
          error={error}
          onCancel={() => setAction(null)}
          onSubmit={(code) =>
            void run(async () => {
              for (const target of action.group.targets) await post('agent', target, code)
            }, `Paused. The ${action.group.name} will not start anything new until you resume it.`)
          }
        />
      ) : null}
      {action?.kind === 'resume' ? (
        <CodeForm
          key={`resume-${round}`}
          id="agent-code"
          title={`Resume the ${action.group.name}`}
          explain={`The ${action.group.name} carries on with its work.`}
          submitLabel={`Resume the ${action.group.name}`}
          busy={busy}
          error={error}
          onCancel={() => setAction(null)}
          onSubmit={(code) =>
            void run(async () => {
              for (const target of action.group.targets) await release('agent', target, code)
            }, `Resumed. The ${action.group.name} carries on.`)
          }
        />
      ) : null}
      {action?.kind === 'stop' ? (
        <CodeForm
          key={`stop-${round}`}
          id="stop-code"
          title="Stop everything?"
          explain="This stops all your agents now."
          submitLabel="Stop everything now"
          danger
          busy={busy}
          error={error}
          onCancel={() => setAction(null)}
          onSubmit={(code) =>
            void run(async () => void (await post('brand', null, code)), 'Everything is stopped.')
          }
        >
          <ul className="small stack">
            <li>Stops now: all agents, all posting, all ads and all AI content being made.</li>
            <li>Kept: your plan, your answers, your uploads and everything made so far.</li>
            <li>Charged: nothing more. Nothing is ever charged automatically.</li>
          </ul>
        </CodeForm>
      ) : null}
      {action?.kind === 'start' ? (
        <CodeForm
          key={`start-${round}`}
          id="start-code"
          title="Start again?"
          explain="Your agents carry on with their work, and waiting work resumes."
          submitLabel="Start everything again"
          busy={busy}
          error={error}
          onCancel={() => setAction(null)}
          onSubmit={(code) =>
            void run(
              async () => void (await release('brand', null, code)),
              'Started again. Waiting work resumes.',
            )
          }
        />
      ) : null}

      <div className="cols" style={{ marginTop: 26 }}>
        <section aria-labelledby="h-recent">
          <div className="sec-head">
            <h2 id="h-recent">What happened today</h2>
            <p>
              Newest first. Posts that need your yes wait in{' '}
              <Link href={`/b/${brandId}/inbox`}>Approvals</Link>.
            </p>
          </div>
          {named.length === 0 ? (
            <Empty title="Nothing yet.">Your agents’ work appears here as it happens.</Empty>
          ) : (
            <div className="stack">
              {today.length > 0 ? (
                <Feed label="Today" items={today} />
              ) : (
                <p className="muted">Nothing yet today.</p>
              )}
              {earlier.length > 0 ? (
                <>
                  <h3 className="h3">Earlier</h3>
                  <Feed label="Earlier" items={earlier} />
                </>
              ) : null}
            </div>
          )}
        </section>
        <aside aria-labelledby="h-free">
          <div className="sec-head">
            <h2 id="h-free">What agents do without asking</h2>
          </div>
          <div className="panel pad stack">
            <ul className="list" style={{ margin: '-6px 0' }}>
              <li>
                <span>
                  <b>Without asking:</b> read your website, plan, research, write drafts and scripts, and
                  check everything.
                </span>
              </li>
              <li>
                <span>
                  <b>Only after your yes:</b> every post, and every picture or video made with AI, after you
                  see its price.
                </span>
              </li>
            </ul>
            <p className="small sub">
              Nothing is published and nothing is spent on AI content without your yes. This cannot be turned
              off.
            </p>
          </div>
        </aside>
      </div>
    </main>
  )
}
