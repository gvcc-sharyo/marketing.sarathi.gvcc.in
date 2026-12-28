'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { EACH_MONTH_PAID } from '../stopping-words'
import {
  AGENTS_AT_START,
  CAMPAIGN_PRICE,
  CREDIT_PRICE,
  FAQ,
  GST_RATE,
  PLATFORMS,
  SERVICES,
  TEAM,
  inr,
  orderLines,
  type ContentSource,
  type Platform,
  type ServiceName,
} from './site-data'
import { SignInDialog } from './SignInDialog'

// The public website at the front address (docs/mockups/site.html): what the service is, a live sample of the control
// room, a price builder, how it works, the free check and the questions people ask. Names, prices and numbers are
// samples until the real prices are set in the admin pages; the page says so in its footer.

function Logo() {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
      <circle cx="17" cy="17" r="14.5" fill="none" stroke="#1268a6" strokeWidth="2.4" />
      <circle cx="17" cy="17" r="3.6" fill="#0a2f4e" />
      <g stroke="#1268a6" strokeWidth="2" strokeLinecap="round">
        <path d="M17 4.5v8M17 21.5v8M4.5 17h8M21.5 17h8M8.2 8.2l5.6 5.6M20.2 20.2l5.6 5.6M25.8 8.2l-5.6 5.6M13.8 20.2l-5.6 5.6" />
      </g>
    </svg>
  )
}

const STATE_WORDS = {
  working: 'Working',
  waiting: 'Waiting for you',
  paused: 'Paused',
  stopped: 'Stopped',
} as const
type AgentState = keyof typeof STATE_WORDS

interface LiveAgent {
  name: string
  cost: number
  tasks: readonly string[]
  base: 'working' | 'waiting'
  state: AgentState
  at: number
}

// A working sample of the control room: the numbers creep up, an agent can be paused, everything can be stopped.
function ControlRoom() {
  const [agents, setAgents] = useState<LiveAgent[]>(() =>
    AGENTS_AT_START.map((a) => ({ ...a, state: a.base, at: 0 })),
  )
  const [stopped, setStopped] = useState(false)
  const [note, setNote] = useState('This is a working sample. Pick Stop everything and watch what happens.')
  const barRef = useRef<HTMLSpanElement>(null)
  const fixed = 655 + 4010
  const limit = 30000

  useEffect(() => {
    if (barRef.current) barRef.current.style.width = `${Math.min(100, (fixed / limit) * 100)}%`
  }, [])

  useEffect(() => {
    if (stopped) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const id = window.setInterval(
      () => {
        setAgents((all) => {
          const running = all.filter((a) => a.state === 'working')
          if (running.length === 0) return all
          const pick = running[Math.floor(Math.random() * running.length)]
          return all.map((a) =>
            a === pick
              ? {
                  ...a,
                  cost: a.cost + 2 + Math.floor(Math.random() * 8),
                  at: Math.random() < 0.45 ? a.at + 1 : a.at,
                }
              : a,
          )
        })
      },
      calm ? 4000 : 1900,
    )
    return () => window.clearInterval(id)
  }, [stopped])

  const toggleStop = () => {
    const next = !stopped
    setStopped(next)
    setAgents((all) => all.map((a) => ({ ...a, state: next ? 'stopped' : a.base })))
    if (next) {
      const d = new Date()
      const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      setNote(
        `Everything stopped at ${time}. Nothing more is charged. Your plan, answers and uploads are kept.`,
      )
    } else {
      setNote('Agents are back at work. This is a working sample.')
    }
  }
  const togglePause = (name: string) =>
    setAgents((all) =>
      all.map((a) => (a.name === name ? { ...a, state: a.state === 'paused' ? a.base : 'paused' } : a)),
    )
  const total = agents.reduce((sum, a) => sum + a.cost, 0)

  return (
    <div className={`room${stopped ? ' stopped' : ''}`} aria-labelledby="room-title">
      <div className="room-bar">
        <b id="room-title">Greenleaf Organics</b>
        <span>December plan</span>
        <span className="live">
          <i />
          <span>{stopped ? 'Stopped' : 'Live'}</span>
        </span>
      </div>
      <div className="spend">
        <div className="big">
          <span className="amt num">{inr(fixed)}</span>
          <span className="of">used of your {inr(limit)} limit for AI content and ads</span>
        </div>
        <div className="meter" role="img" aria-label="Share of your monthly limit used">
          <span ref={barRef} />
        </div>
        <div className="split num">
          <span>
            Agents’ work <b>{inr(total)}</b> (in your fee)
          </span>
          <span>
            AI tools <b>{inr(655)}</b>
          </span>
          <span>
            Ads, paid by you <b>{inr(4010)}</b>
          </span>
        </div>
      </div>
      <ul className="agents">
        {agents.map((a) => (
          <li key={a.name} data-s={a.state}>
            <span className="who">
              <i className="dot" />
              {a.name} <span className="state">{STATE_WORDS[a.state]}</span>
            </span>
            <span className="cost num">{inr(a.cost)}</span>
            <span className="what">
              {a.state === 'stopped' || a.state === 'paused'
                ? 'Not working. Nothing is charged.'
                : (a.tasks[a.at % a.tasks.length] ?? '')}
            </span>
            <button
              className="pz"
              type="button"
              hidden={stopped || a.base === 'waiting'}
              aria-label={`${a.state === 'paused' ? 'Resume' : 'Pause'} ${a.name}`}
              onClick={() => togglePause(a.name)}
            >
              {a.state === 'paused' ? 'Resume' : 'Pause'}
            </button>
          </li>
        ))}
      </ul>
      <div className="room-foot">
        <p role={stopped ? 'status' : undefined}>{note}</p>
        <button className="stopbtn" type="button" onClick={toggleStop}>
          {stopped ? 'Start again' : 'Stop everything'}
        </button>
      </div>
    </div>
  )
}

function PriceBuilder() {
  const [picked, setPicked] = useState<Record<ServiceName, boolean>>({ SEO: true, AEO: false, GEO: true })
  const [campaigns, setCampaigns] = useState(true)
  const [platforms, setPlatforms] = useState<Record<Platform, boolean>>({
    Meta: true,
    Google: false,
    LinkedIn: true,
    X: false,
  })
  const [source, setSource] = useState<ContentSource>('both')
  const count = PLATFORMS.filter((p) => platforms[p.key]).length
  const { lines, subtotal, gst, total } = orderLines({ picked, campaigns, platformCount: count, source })
  const ai = source !== 'own'

  return (
    <div className="builder">
      <div>
        <div className="group">
          <h3>Be found online</h3>
          <p>Start with search, or with the AI assistants your buyers now ask.</p>
          {SERVICES.map((s) => (
            <label key={s.key} className="pick">
              <input
                type="checkbox"
                checked={picked[s.key]}
                onChange={(e) => setPicked({ ...picked, [s.key]: e.target.checked })}
              />
              <span className="t">{s.title}</span>
              <span className="p num">
                {inr(s.price)} <small>a month</small>
              </span>
              <span className="d">{s.text}</span>
            </label>
          ))}
        </div>

        <div className="group">
          <h3>Run campaigns</h3>
          <p>
            Posts, ads, or both, on the platforms you pick. You set a monthly ad cap and pay the platform
            yourself.
          </p>
          <label className="pick">
            <input type="checkbox" checked={campaigns} onChange={(e) => setCampaigns(e.target.checked)} />
            <span className="t">Campaigns on social and ad platforms</span>
            <span className="p num">
              {inr(CAMPAIGN_PRICE)} <small>per platform, a month</small>
            </span>
            <span className="d">
              Plans, writes and designs the content, then publishes it after you approve.
            </span>
          </label>
          <div className={`chips${campaigns ? '' : ' off'}`} role="group" aria-label="Platforms">
            {PLATFORMS.map((p) => (
              <button
                key={p.key}
                className="chip"
                type="button"
                aria-pressed={platforms[p.key]}
                tabIndex={campaigns ? 0 : -1}
                onClick={() => {
                  if (campaigns) setPlatforms({ ...platforms, [p.key]: !platforms[p.key] })
                }}
              >
                {p.label}
              </button>
            ))}
            <button className="chip" type="button" disabled>
              TikTok, later
            </button>
            <button className="chip" type="button" disabled>
              Pinterest, later
            </button>
          </div>
          <p className="chips-note">
            {campaigns
              ? count
                ? `${count} ${count === 1 ? 'platform' : 'platforms'} chosen.`
                : 'Choose at least one platform.'
              : 'Turn on campaigns to choose platforms.'}
          </p>
        </div>

        <div className="group">
          <h3>Where your pictures and videos come from</h3>
          <p>Upload your own, let AI tools make them, or use both. You can change this later.</p>
          <label className="pick">
            <input type="radio" name="src" checked={source === 'own'} onChange={() => setSource('own')} />
            <span className="t">I will upload my own</span>
            <span className="p num">{inr(0)}</span>
            <span className="d">
              Photos and videos: JPEG, PNG, WebP, MP4, MOV or WebM, up to 100 MB each.
            </span>
          </label>
          <label className="pick">
            <input type="radio" name="src" checked={source === 'ai'} onChange={() => setSource('ai')} />
            <span className="t">Make it with AI tools</span>
            <span className="p num">
              {inr(CREDIT_PRICE)} <small>credit</small>
            </span>
            <span className="d">
              Designs and videos made with Canva, Runway and Higgsfield, paid from a credit you top up.
            </span>
          </label>
          <label className="pick">
            <input type="radio" name="src" checked={source === 'both'} onChange={() => setSource('both')} />
            <span className="t">Both</span>
            <span className="p num">
              {inr(CREDIT_PRICE)} <small>credit</small>
            </span>
            <span className="d">Your own files first. AI fills the gaps.</span>
          </label>
          {ai ? (
            <div className="est">
              <div>
                <span>Canva design</span>
                <span className="num">about {inr(30)} each</span>
              </div>
              <div>
                <span>Runway video clip, 10 seconds</span>
                <span className="num">about {inr(150)} each</span>
              </div>
              <div>
                <span>Higgsfield image or clip</span>
                <span className="num">
                  about {inr(25)} or {inr(250)}
                </span>
              </div>
              <p>You see an estimate before every batch, and work stops at the limit you set.</p>
            </div>
          ) : null}
        </div>
      </div>

      <aside className="receipt" aria-labelledby="rc-h">
        <h3 id="rc-h">Your order</h3>
        <div>
          {lines.length ? (
            lines.map((l) => (
              <div key={l.label} className="ln">
                <span>{l.label}</span>
                <span className="num">{inr(l.amount)}</span>
              </div>
            ))
          ) : (
            <p className="none">Nothing chosen yet. Tick a service to start.</p>
          )}
        </div>
        <div className="ln muted">
          <span>GST {Math.round(GST_RATE * 100)}%</span>
          <span className="num">{inr(gst)}</span>
        </div>
        <div className="tot">
          <span>Total today</span>
          <b className="num">{inr(total)}</b>
        </div>
        <Link
          className={`btn primary${subtotal ? '' : ' dim'}`}
          href="/sign-up"
          aria-disabled={subtotal ? 'false' : 'true'}
          onClick={(e) => {
            if (!subtotal) e.preventDefault()
          }}
        >
          Continue: create your account
        </Link>
        <p className="fine">
          Services are paid by the month. {EACH_MONTH_PAID} AI credit is a one-time top-up that lasts 12
          months. Stop any time. Ad spend is not included: you set a cap and pay the platform. Prices on this
          page are samples.
        </p>
      </aside>
    </div>
  )
}

export function SiteHome({ onSignedIn }: { onSignedIn?: () => void } = {}) {
  const router = useRouter()
  const [signingIn, setSigningIn] = useState(false)
  const openSignIn = (e: React.MouseEvent) => {
    e.preventDefault()
    setSigningIn(true)
  }
  const inputRef = useRef<HTMLInputElement>(null)
  const [site, setSite] = useState('')
  const [placeholder, setPlaceholder] = useState('greenleaf.example')

  const focusCheck = (e: React.MouseEvent) => {
    e.preventDefault()
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById('top')?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' })
    window.setTimeout(() => inputRef.current?.focus(), calm ? 0 : 450)
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!site.trim()) {
      inputRef.current?.focus()
      setPlaceholder('Type your website address')
      return
    }
    router.push('/free-check')
  }

  return (
    <div className="site">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <div className="wrap">
          <a className="brand" href="#top" aria-label="Sarathi Marketing, home">
            <Logo />
            <span>
              Sarathi<small>Marketing by GVCC</small>
            </span>
          </a>
          <nav className="nav" aria-label="Main">
            <a href="#services">Services and prices</a>
            <a href="#how">How it works</a>
            <a href="#free-check">Free website check</a>
            <a href="#questions">Questions</a>
          </nav>
          <div className="end">
            <Link className="signin" href="/sign-in" onClick={openSignIn}>
              Sign in
            </Link>
            <a className="btn primary sm" href="#check-site" onClick={focusCheck}>
              Check my website free
            </a>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="hero" id="top">
          <div className="wrap">
            <div>
              <h1>A marketing team you can watch, and stop any time.</h1>
              <p className="lede">
                Choose search, AI-assistant visibility or social and paid campaigns. Pay by the month, answer
                one questionnaire, then see what every agent is doing and what it costs. You approve every
                post, ad and budget.
              </p>
              <form className="check" noValidate onSubmit={submit}>
                <label htmlFor="check-site">Your website</label>
                <div className="row">
                  <input
                    id="check-site"
                    ref={inputRef}
                    name="site"
                    type="text"
                    inputMode="url"
                    autoComplete="url"
                    placeholder={placeholder}
                    value={site}
                    onChange={(e) => setSite(e.target.value)}
                  />
                  <button className="btn primary" type="submit">
                    Check my website free
                  </button>
                </div>
                <p>You get a score and a fix-first list in about two minutes. No card needed.</p>
                <p className="alt">
                  Already know what you want? <a href="#services">See services and prices</a>.
                </p>
              </form>
            </div>
            <ControlRoom />
          </div>
        </section>

        <section className="promise" aria-label="Our promises">
          <div className="wrap">
            <p>
              <b>You approve first.</b>Posts, ads and budgets wait for your yes. Nothing goes out without it.
            </p>
            <p>
              <b>You can stop.</b>One agent, one service, or everything. Stopping takes effect before the next
              step.
            </p>
            <p>
              <b>You see the cost.</b>One monthly fee for the agents’ work. AI tools and ads, as they happen,
              against limits you set.
            </p>
          </div>
        </section>

        <section className="sect" id="services">
          <div className="wrap">
            <div className="sect-head">
              <h2>Choose what you need. The price moves as you choose.</h2>
              <p className="lede">
                Each service is a monthly price you can stop. No set-up fee, no plan to fit into.
              </p>
            </div>
            <PriceBuilder />
          </div>
        </section>

        <section className="sect tint" id="how">
          <div className="wrap">
            <div className="sect-head">
              <h2>From choosing to agents at work, in one sitting.</h2>
            </div>
            <ol className="seq">
              <li>
                <b>Choose</b>
                <span>Pick services, platforms and how your content is made.</span>
              </li>
              <li>
                <b>Pay</b>
                <span>See the full order with tax first. Pay by UPI or card.</span>
              </li>
              <li>
                <b>Answer one questionnaire</b>
                <span>
                  Only questions for what you bought. We read your site first and fill in what we can.
                </span>
              </li>
              <li>
                <b>Agents start</b>
                <span>Each one has a clear job. Nothing runs before you have paid and answered.</span>
              </li>
              <li>
                <b>You watch, approve and stop</b>
                <span>See every agent and its cost live. Approve posts and ads. Stop any time.</span>
              </li>
            </ol>
          </div>
        </section>

        <section className="sect" id="free-check">
          <div className="wrap free">
            <div>
              <h2>See where you stand before you pay anything.</h2>
              <p className="lede">
                The free check reads your public pages and asks an AI assistant the questions your buyers ask.
                You get a report you can keep, as a PDF.
              </p>
              <ul className="facts">
                <li>A site health score and the fixes in order of effect</li>
                <li>How often an AI assistant names you, and who it names instead</li>
                <li>Measured by software, then explained in plain words</li>
              </ul>
              <div className="acts">
                <a className="btn primary" href="#check-site" onClick={focusCheck}>
                  Run my free check
                </a>
                <Link className="btn" href="/free-check">
                  See a full sample report
                </Link>
              </div>
            </div>
            <div className="sheet" aria-label="Sample report">
              <div className="hd">
                <div>
                  <b>greenleaf.example</b>
                  <span>Checked 16 December, 23 pages read</span>
                </div>
                <span className="pdf">Download PDF</span>
              </div>
              <div className="scores">
                <div>
                  <div className="n num">
                    62 <small>of 100</small>
                  </div>
                  <p>Site health. Most lost points come from three fixable things.</p>
                </div>
                <div>
                  <div className="n num">
                    3 <small>of 10</small>
                  </div>
                  <p>AI answers that name you. Your site is cited in 1.</p>
                </div>
              </div>
              <div className="fix">
                <h4>Fix first</h4>
                <ul>
                  <li>
                    <span className="sev hi">High</span>
                    <b>Your home page has no title</b>
                    <span className="how">
                      Add a 30 to 60 character title that says what you sell and where.
                    </span>
                  </li>
                  <li>
                    <span className="sev hi">High</span>
                    <b>Your robots file blocks AI crawlers</b>
                    <span className="how">Allow GPTBot and ClaudeBot so assistants can read your site.</span>
                  </li>
                  <li>
                    <span className="sev md">Medium</span>
                    <b>14 images have no description</b>
                    <span className="how">
                      Describe each image in a short phrase. The list is in the report.
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="sect tint">
          <div className="wrap two">
            <div>
              <div className="sect-head tight">
                <h2>A named team, each with one job.</h2>
                <p className="lede">
                  You see the same agents the dashboard shows, with what each is doing right now.
                </p>
              </div>
              <ul className="team">
                {TEAM.map(([name, job]) => (
                  <li key={name}>
                    <b>{name}</b>
                    <span>{job}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <div className="sect-head tight">
                <h2>Your content, or made for you. Your choice.</h2>
              </div>
              <div className="twoways">
                <div className="way">
                  <h3>Use your own pictures and videos</h3>
                  <p>
                    Upload product photos, shop videos, anything you own. We check the shape and size, you
                    approve how it is used, and nothing is changed without you seeing it.
                  </p>
                </div>
                <div className="way">
                  <h3>Have AI tools make it</h3>
                  <p>
                    Designs and videos made to your brand kit. Every batch shows an estimate first, and you
                    can set a monthly cap.
                  </p>
                  <p className="tools">Canva, Runway and Higgsfield</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="sect" id="questions">
          <div className="wrap">
            <div className="sect-head">
              <h2>Questions people ask before they buy.</h2>
            </div>
            <div className="faq">
              {FAQ.map(([q, a]) => (
                <details key={q}>
                  <summary>{q}</summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="close">
          <div className="wrap">
            <div>
              <h2>Start with the free check.</h2>
              <p>Two minutes, no card. If it shows work worth doing, order it here and watch it start.</p>
            </div>
            <a className="btn" href="#check-site" onClick={focusCheck}>
              Check my website free
            </a>
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap">
          <p>
            Sarathi Marketing is a service of GVCC. Names, prices and numbers on this page are samples for a
            design preview.
          </p>
          <nav aria-label="Footer">
            <Link href="/free-check">Free website check</Link>
            <Link href="/refunds">Refunds and stopping</Link>
            <Link href="/terms">Service terms</Link>
            <Link href="/privacy">Privacy notice</Link>
            <Link href="/contact">Contact us</Link>
            <Link href="/sign-in" onClick={openSignIn}>
              Sign in
            </Link>
          </nav>
        </div>
      </footer>
      {signingIn ? (
        <SignInDialog
          onClose={() => setSigningIn(false)}
          onSignedIn={() => (onSignedIn ? onSignedIn() : router.push('/'))}
          onEnrol={() => router.push('/enrol')}
        />
      ) : null}
    </div>
  )
}
