'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { signOut } from '../../api/auth'
import { api } from '../../api/client'
import { contentPlanReply, reportListReply, servicesReply, spendingReply } from '../../api/schemas'
import { useLoad } from '../../api/use-load'
import { LoadError } from '../../frame/LoadError'
import { formatRupees } from '../customer-words'
import { dayMonth } from '../report-words'
import { limitsSentence } from '../spending-words'
import { PLATFORM_SHORT } from './order-words'

const STATE = {
  setting_up: {
    tag: 'info',
    word: 'Setting up',
    text: 'Waiting for your questionnaire before its agents start.',
  },
  working: { tag: 'ok', word: 'Working', text: 'Its agents are working now.' },
  paused: { tag: 'warn', word: 'Paused', text: 'Paused. Nothing is running or charged.' },
  ended: { tag: 'plain', word: 'Ended', text: 'This service has ended.' },
} as const

// The services whose work includes posts.
const WITH_POSTS = new Set(['meta', 'google', 'linkedin', 'x', 'content'])

const MARK = { done: ['ok', 'Done'], now: ['info', 'Now'], next: ['plain', 'Next'] } as const
interface Step {
  title: string
  mark: keyof typeof MARK
  text: string
  link?: { to: string; words: string }
}

// Done, now and next, each read from what is recorded. A step that could not be read is left out rather than
// shown as not started.
function WhereThingsStand({
  brandId,
  finished,
  posts,
}: {
  brandId: string
  finished: boolean
  posts: boolean
}) {
  const reports = useLoad(
    () => api(reportListReply, 'GET', `/brands/${brandId}/reports`),
    `starting-reports-${brandId}`,
  )
  const plans = useLoad(
    () => api(contentPlanReply, 'GET', `/brands/${brandId}/content/plan`),
    `starting-plan-${brandId}`,
  )
  const steps: Step[] = [
    finished
      ? {
          title: 'Your questionnaire',
          mark: 'done',
          text: 'Your answers are saved as your confirmed facts.',
        }
      : {
          title: 'Your questionnaire',
          mark: 'now',
          text: 'Answer the questions about your business.',
          link: { to: '/order/questionnaire', words: 'Answer them' },
        },
  ]

  if (reports.state === 'ready') {
    const list = reports.data.reports
    const ready = list.find((r) => r.state === 'ready')
    const title = 'A check of your website'
    if (ready) {
      const score = ready.score === null ? '' : ` Score ${ready.score} out of 100.`
      steps.push({
        title,
        mark: 'done',
        text: `Checked on ${dayMonth(ready.createdAt)}.${score}`,
        link: { to: `/reports/${ready.id}`, words: 'Read it' },
      })
    } else if (list.some((r) => r.state === 'queued' || r.state === 'running')) {
      steps.push({ title, mark: 'now', text: 'Running now.' })
    } else if (list.some((r) => r.state === 'failed')) {
      steps.push({ title, mark: 'next', text: 'The last check could not finish.' })
    } else steps.push({ title, mark: 'next', text: 'Not run yet.' })
  }

  if (plans.state === 'ready') {
    const states = plans.data.plans
      .flatMap((p) => p.slots.map((s) => s.state))
      .filter((s) => s !== 'stopped' && s !== 'rejected')
    const count = (state: string) => states.filter((s) => s === state).length
    if (posts || states.length > 0) {
      steps.push(
        states.length > 0
          ? {
              title: 'Planning your posts',
              mark: 'done',
              text: `${states.length} ${states.length === 1 ? 'post' : 'posts'} planned.`,
            }
          : { title: 'Planning your posts', mark: 'next', text: 'Not planned yet.' },
      )
      const title = 'Your first posts'
      if (count('posted') > 0) steps.push({ title, mark: 'done', text: `${count('posted')} posted.` })
      else if (count('awaiting_approval') > 0)
        steps.push({
          title,
          mark: 'now',
          text: `${count('awaiting_approval')} waiting for your approval.`,
          link: { to: '/inbox', words: 'Look at them' },
        })
      else if (count('approved') > 0)
        steps.push({ title, mark: 'now', text: `${count('approved')} approved, ready to post.` })
      else if (count('in_production') > 0) steps.push({ title, mark: 'now', text: 'Being written.' })
      else
        steps.push({
          title,
          mark: 'next',
          text: 'They come to you for approval before anything is published.',
        })
    }
  }

  return (
    <section className="panel" aria-label="Where things stand">
      <ul className="list">
        {steps.map((step) => (
          <li key={step.title}>
            <span className={`tag ${MARK[step.mark][0]} plain`}>{MARK[step.mark][1]}</span>
            <div className="grow">
              <b>{step.title}</b>
              <div className="small sub">
                {step.text}
                {step.link ? (
                  <>
                    {' '}
                    <Link href={`/b/${brandId}${step.link.to}`}>{step.link.words}</Link>
                  </>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

// The limits already set, in words: what was chosen when ordering. If they cannot be read (this person may not see
// spending, or the platform did not answer) it says the general thing instead of leaving a gap.
function YourLimits({ brandId }: { brandId: string }) {
  const loaded = useLoad(
    () => api(spendingReply, 'GET', `/brands/${brandId}/spending`),
    `starting-limits-${brandId}`,
  )
  const named =
    loaded.state === 'ready'
      ? limitsSentence(
          loaded.data.limits,
          (key) => PLATFORM_SHORT[key] ?? key,
          (inr) => formatRupees(String(BigInt(inr) * 1_000_000n)),
        )
      : null
  return (
    <>
      {named
        ? `Your spending limits are already set: ${named}. `
        : 'Your spending limits cover AI content and ads only. '}
      Agent work is in your fee and never counts against them.
    </>
  )
}

// After paying (docs/mockups/starting.html): each service you bought and where it really stands. The agents of a
// service start once its questionnaire is done, so the list says "Setting up" until then rather than pretend.
export function Starting({ brandId }: { brandId: string }) {
  const router = useRouter()
  const leave = () =>
    void signOut().then(
      () => router.push('/sign-in'),
      () => router.push('/sign-in'),
    )
  const loaded = useLoad(
    () => api(servicesReply, 'GET', `/brands/${brandId}/services`),
    `starting-${brandId}`,
  )
  if (loaded.state === 'loading') return <p className="page muted">Loading…</p>
  if (loaded.state === 'error') {
    return (
      <main id="content" className="page">
        <LoadError what="your services" error={loaded.error} onRetry={loaded.retry} />
      </main>
    )
  }
  const items = loaded.data.items
  const finished = loaded.data.questionnaireFinished
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>Your services are being set up</h1>
          <p>
            Each one starts once its questionnaire is done. You can watch every agent, and the first work
            comes to you for approval.
          </p>
        </div>
        <div className="actions">
          <span className="tag info">Starting</span>
          <span className="phase">Self-serve</span>
        </div>
      </div>
      <div className="cols">
        <div className="stack-l">
          <section className="panel">
            {items.length === 0 ? (
              <p className="pad muted">
                You have not bought a service yet. <Link href={`/b/${brandId}/order`}>Order a service</Link>.
              </p>
            ) : (
              <ul className="list">
                {items.map((s) => {
                  const state = STATE[s.state]
                  // Once the questionnaire is finished a service is no longer waiting on the customer.
                  const text = s.state === 'setting_up' && finished ? 'Set up by our team.' : state.text
                  return (
                    <li key={s.key}>
                      <span className={`tag ${state.tag} plain`}>{state.word}</span>
                      <div className="grow">
                        <b>{s.name}</b>
                        <div className="small sub">{text}</div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
          {items.length > 0 ? (
            <WhereThingsStand
              brandId={brandId}
              finished={finished === true}
              posts={items.some((s) => WITH_POSTS.has(s.key))}
            />
          ) : null}
          {finished ? (
            <div className="callout">
              Your questionnaire is done. Your answers are saved as your confirmed facts. Ask for ideas and
              pictures any time on Ideas and scripts. Nothing is published until you approve it.
            </div>
          ) : (
            <div className="callout">
              Nothing is published until you approve it. We tell you when the first work is ready.
            </div>
          )}
          <div className="row wrap">
            <Link className="btn primary" href={`/b/${brandId}/ideas`}>
              Ask for ideas or a picture post
            </Link>
            <button className="btn" type="button" onClick={leave}>
              Done for today: sign out and come back later
            </button>
            <Link className="btn" href={`/b/${brandId}`}>
              Go to Home
            </Link>
            <Link className="btn" href={`/b/${brandId}/agents`}>
              See your agents
            </Link>
          </div>
        </div>
        <aside className="panel pad">
          <h2 className="head-17">You are in control</h2>
          <ul className="stack control-list">
            <li>
              See every agent and its cost on <Link href={`/b/${brandId}/agents`}>Agents</Link>.
            </li>
            <li>Stop one agent, one service or everything, any time.</li>
            <li>
              <YourLimits brandId={brandId} /> See <Link href={`/b/${brandId}/spending`}>Spending</Link>.
            </li>
          </ul>
        </aside>
      </div>
    </main>
  )
}
