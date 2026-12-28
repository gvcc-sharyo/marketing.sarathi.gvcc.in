import Link from 'next/link'
import { useState } from 'react'
import type { z } from 'zod'
import type { homeReply } from '../api/schemas'
import { ROLES } from './agency-roster'
import { formatCost, formatTime, words } from './format'
import { TodayBlock } from './Today'

export type Home = z.infer<typeof homeReply>

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

// The name of the team member whose work a run was; an internal agent key only when none is known.
const agentName = (agent: string): string => ROLES.find((r) => r.agents.includes(agent))?.name ?? words(agent)

export function hasProblems(problems: Home['problems']): boolean {
  return problems.deadJobs + problems.openAlerts + problems.reviewCalls > 0
}

// Home: what waits for you first (Today, app-flow 4.1), then the results, the progress and, only when there are
// any, the problems. A block the role may not see comes back null from the core and is left out. In phase 1 the
// results are the agents' runs and cost, and the progress is where the jobs stand. Dead letters are linked only for
// the platform owner, the one person the core lets open them.
export function HomeBlocks({
  brandId,
  home,
  now,
  canSeeDeadLetters,
  isOwner = false,
  onDecided,
  holdBelow = false,
}: {
  brandId: string
  home: Home
  now: number
  canSeeDeadLetters: boolean
  // The platform owner may plan the week from the empty Today block.
  isOwner?: boolean
  onDecided?: () => void
  // The blocks after Today appear once its cards have been read (the screen sets it; a static draw does not).
  holdBelow?: boolean
}) {
  const { results, progress, waiting, problems } = home
  // Today fetches its cards after the page is drawn; the blocks below it wait for them, so what is already on
  // screen is never pushed down when the cards arrive.
  const [todayReady, setTodayReady] = useState(!(holdBelow && waiting))
  return (
    <>
      {waiting ? (
        <section className="sec" aria-labelledby="h-today">
          <div className="sec-head">
            <h2 id="h-today">Today</h2>
            <Link className="more" href={`/b/${brandId}/inbox`}>
              Open inbox
            </Link>
          </div>
          <TodayBlock
            brandId={brandId}
            isOwner={isOwner}
            canApprove
            now={now}
            onDecided={onDecided}
            onLoaded={() => setTodayReady(true)}
          />
        </section>
      ) : null}

      {todayReady && results ? (
        <section className="sec" aria-labelledby="h-results">
          <div className="sec-head">
            <h2 id="h-results">Results</h2>
            <p>This month: the agents’ runs and what they cost</p>
          </div>
          <ul className="ledger figures">
            <li>
              <div className="what">
                <b>Agent runs</b>
                <span>Started this month</span>
              </div>
              <div className="val">{results.runsThisMonth}</div>
            </li>
            <li>
              <div className="what">
                <b>Cost</b>
                <span>AI work this month</span>
              </div>
              <div className="val">
                {results.runsThisMonth === 0 ? (
                  <small>No runs this month</small>
                ) : (
                  <>
                    {formatCost(results.costThisMonth).inr}{' '}
                    <small>{formatCost(results.costThisMonth).usd}</small>
                  </>
                )}
              </div>
            </li>
          </ul>
          {results.lastRuns.length > 0 ? (
            <div className="panel mt-4">
              <div className="ph">
                <h3>Latest runs</h3>
              </div>
              <ul className="list">
                {results.lastRuns.map((run) => (
                  <li key={run.id}>
                    <div>
                      <b>{agentName(run.agent)}</b>
                      <div className="muted small">
                        {words(run.state)} · started {formatTime(run.startedAt)}
                      </div>
                    </div>
                    <span className="sp small">{formatCost(run.cost).inr}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      {todayReady && progress ? (
        <section className="sec" aria-labelledby="h-progress">
          <div className="sec-head">
            <h2 id="h-progress">Progress</h2>
            <p>Where the agents’ jobs stand</p>
          </div>
          <dl className="kv">
            <dt>Waiting to start</dt>
            <dd>{progress.jobs.waiting}</dd>
            <dt>In progress now</dt>
            <dd>{progress.jobs.running}</dd>
            <dt>On hold while work is stopped</dt>
            <dd>{progress.jobs.held}</dd>
            <dt>Could not be finished</dt>
            <dd>{progress.jobs.dead}</dd>
            <dt>Finished</dt>
            <dd>{progress.jobs.finished}</dd>
          </dl>
        </section>
      ) : null}

      {todayReady && hasProblems(problems) ? (
        <section className="sec" aria-labelledby="h-problems">
          <div className="sec-head">
            <h2 id="h-problems">Problems</h2>
            <Link className="more" href={`/b/${brandId}/alerts`}>
              All alerts
            </Link>
          </div>
          <div className="panel">
            <ul className="list">
              {problems.deadJobs > 0 ? (
                <li>
                  <span className="dot danger" />
                  <b>{plural(problems.deadJobs, 'job is', 'jobs are')} in dead letters</b>
                  {canSeeDeadLetters ? (
                    <Link className="sp btn sm" href={`/b/${brandId}/agents/dead-letters`}>
                      Open
                    </Link>
                  ) : (
                    <span className="sp muted small">The platform owner deals with these.</span>
                  )}
                </li>
              ) : null}
              {problems.openAlerts > 0 ? (
                <li>
                  <span className="dot warn" />
                  <b>{plural(problems.openAlerts, 'open alert', 'open alerts')}</b>
                  <Link className="sp btn sm" href={`/b/${brandId}/alerts`}>
                    Open
                  </Link>
                </li>
              ) : null}
              {problems.reviewCalls > 0 ? (
                <li>
                  <span className="dot info" />
                  <b>{plural(problems.reviewCalls, 'model call needs', 'model calls need')} review</b>
                  <Link className="sp btn sm" href={`/b/${brandId}/agents`}>
                    Open
                  </Link>
                </li>
              ) : null}
            </ul>
          </div>
        </section>
      ) : null}
    </>
  )
}
