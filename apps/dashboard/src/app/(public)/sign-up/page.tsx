import { SignUpForm } from '../../../screens/site/SignUpForm'

// Create an account (docs/mockups/billing.html): a visitor makes their own account and business, then chooses services.
export default function SignUp() {
  return (
    <main id="content" className="signup-page">
      <div className="signup-wrap">
        <div>
          <div className="row wrap gap10">
            <b>Sarathi Marketing</b>
            <span className="phase">Self-serve</span>
          </div>
          <h1>Get your business found, and your marketing done</h1>
          <p className="sub top-gap readable">
            Pick the services you need, pay for them, answer one questionnaire, and a team of AI agents starts
            work. You see what each agent is doing and what it costs, and you can stop at any time.
          </p>
        </div>
        <SignUpForm />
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
