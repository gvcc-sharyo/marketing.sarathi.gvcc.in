'use client'
import { useCallback, useEffect, useState } from 'react'
import { ApiError, api } from '../api/client'
import { agentsReply, killSwitchReply, runsReply, switchReleasedReply, switchSetReply } from '../api/schemas'
import { roleIn } from '../api/session'
import { useLoad } from '../api/use-load'
import { Empty } from '../frame/Empty'
import { useFrame } from '../frame/frame-context'
import { LoadError } from '../frame/LoadError'
import { useShell } from '../frame/shell-context'
import { afterWrite, readAfterWrite } from './after-write'
import { CodeForm, codeFailure } from './CodeForm'
import { customerAgent } from './customer-agent-words'
import { formatRupees } from './customer-words'
import { formatTime } from './format'

interface Group {
  name: string
  does: string
  targets: string[]
  running: boolean
  paused: boolean
  inrMicros: bigint
}

const load = async (brandId: string) => {
  const [agents, runs, switches] = await Promise.all([
    api(agentsReply, 'GET', `/brands/${brandId}/agents`),
    api(runsReply, 'GET', `/brands/${brandId}/runs`),
    api(killSwitchReply, 'GET', `/brands/${brandId}/kill-switch`),
  ])
  return { agents: agents.items, runs: runs.items, switches: switches.switches }
}
type Data = Awaited<ReturnType<typeof load>>

// One row per agent a customer knows by name; the agents behind one name are paused and resumed together.
export function groupAgents(data: Data): { groups: Group[]; stopped: boolean } {
  const stopped = data.switches.some((s) => s.scope === 'brand')
  const pausedTargets = new Set(data.switches.filter((s) => s.scope === 'agent').map((s) => s.target))
  const byName = new Map<string, Group>()
  for (const item of data.agents) {
    const known = customerAgent(item.agent)
    if (!known) continue
    const group = byName.get(known.name) ?? {
      name: known.name,
      does: known.does,
      targets: [],
      running: false,
      paused: false,
      inrMicros: 0n,
    }
    group.targets.push(item.agent)
    group.running ||= item.state === 'running'
    group.paused ||= pausedTargets.has(item.agent)
    group.inrMicros += BigInt(item.costThisMonth.inrMicros)
    byName.set(known.name, group)
  }
  return { groups: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)), stopped }
}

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
  const recent = data.runs
    .map((r) => ({ run: r, known: customerAgent(r.agent) }))
    .filter((r) => r.known !== null)
    .slice(0, 8)
  const total = groups.reduce((sum, g) => sum + g.inrMicros, 0n)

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

      {groups.length === 0 ? (
        <Empty title="No agents are working for you yet.">
          They appear here as soon as your first service starts.
        </Empty>
      ) : (
        <div className="panel">
          <ul className="list">
            {groups.map((group) => {
              const state =
                stopped || group.paused ? 'Paused by you' : group.running ? 'Working' : 'Waiting for work'
              return (
                <li key={group.name} className="wrap-row">
                  <div className="grow">
                    <b>{group.name}</b>
                    <div className="muted small">{group.does}</div>
                  </div>
                  <span className="muted small">{formatRupees(group.inrMicros.toString())}</span>
                  <span
                    className={`tag ${state === 'Working' ? 'ok' : state === 'Paused by you' ? 'danger' : ''}`}
                  >
                    {state}
                  </span>
                  {stopped ? null : group.paused ? (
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
                </li>
              )
            })}
          </ul>
          <p className="muted small pad">
            All agents this month: {formatRupees(total.toString())}. Included in your fee, never charged
            again.
          </p>
        </div>
      )}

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
            <li>Charged: nothing more. Services do not renew until you start them again.</li>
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

      <section className="sec" aria-labelledby="h-recent">
        <div className="sec-head">
          <h2 id="h-recent">What happened recently</h2>
          <p>Newest first.</p>
        </div>
        {recent.length === 0 ? (
          <Empty title="Nothing yet.">Your agents’ work appears here as it happens.</Empty>
        ) : (
          <div className="panel">
            <ul className="list">
              {recent.map(({ run: r, known }) => (
                <li key={r.id}>
                  <div>
                    <b>{known?.name}</b> {RUN_WORDS[r.state] ?? r.state}
                    <div className="muted small">{formatTime(r.startedAt)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </main>
  )
}
