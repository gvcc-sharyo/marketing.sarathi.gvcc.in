import Link from 'next/link'

// Create an account (docs/mockups/billing.html). Self-serve sign-up opens with payments; until then an account is
// made by invitation, and the page says so instead of pretending to submit.
export default function SignUp() {
  return (
    <main id="content" className="signup-page">
      <div className="signup-wrap">
        <div>
          <div className="row wrap gap10">
            <b>Sarathi</b>
            <span className="phase">Self-serve</span>
          </div>
          <h1>Get your business found, and your marketing done</h1>
          <p className="sub top-gap readable">
            Pick the services you need, pay for them, answer one questionnaire, and a team of AI agents starts
            work. You see what each agent is doing and what it costs, and you can stop at any time.
          </p>
        </div>
        <form className="panel pad stack-l">
          <h2 className="h-18">Create your account</h2>
          <div className="callout">
            <b>Sign-up opens when payments are connected.</b> Until then an account is made by invitation.
          </div>
          <div className="field">
            <label htmlFor="biz">Business name</label>
            <input className="input" id="biz" disabled />
          </div>
          <div className="field">
            <label htmlFor="site">Website or product page</label>
            <input className="input" id="site" placeholder="https://" disabled />
            <p className="small sub">We only read public pages. You can change it later.</p>
          </div>
          <div className="field">
            <label htmlFor="em">Your email</label>
            <input className="input" id="em" type="email" disabled />
          </div>
          <div className="field">
            <label htmlFor="pw">Password</label>
            <input className="input" id="pw" type="password" disabled />
          </div>
          <p className="small sub">
            Next you set up a second sign-in step (an authenticator app), as everyone does, then you choose
            your services.
          </p>
          <div className="row">
            <button className="btn primary" type="button" disabled>
              Create account and choose services
            </button>
            <Link className="btn ghost" href="/sign-in">
              I already have an account
            </Link>
          </div>
        </form>
        <div className="grid3">
          <div className="panel pad">
            <b>Pay for what you pick</b>
            <p className="small sub top-gap">No bundle you do not need. Prices are shown before you pay.</p>
          </div>
          <div className="panel pad">
            <b>See every agent at work</b>
            <p className="small sub top-gap">What it is doing now, and what it has cost so far.</p>
          </div>
          <div className="panel pad">
            <b>Stop any time</b>
            <p className="small sub top-gap">One button stops all work and publishing.</p>
          </div>
        </div>
      </div>
    </main>
  )
}
