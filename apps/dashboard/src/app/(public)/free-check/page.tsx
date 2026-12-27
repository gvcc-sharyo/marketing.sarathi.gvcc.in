import Link from 'next/link'

// The free website check (docs/mockups/free-check.html). Until the live check is connected this page shows the sample
// report, and says so.
export default function FreeCheck() {
  return (
    <main id="content">
      <div className="fc-top">
        <div className="fc-in">
          <b className="fc-brand">Sarathi</b>
          <span className="small sub">Free website check</span>
          <Link className="btn sm push" href="/">
            Back to the website
          </Link>
        </div>
      </div>
      <div className="fc">
        <div className="callout">
          <b>Sample report.</b> The live check opens soon. This is what you will get: a score, the fixes in
          order of effect, and how often an AI assistant names you.
        </div>
        <div className="page-head">
          <div>
            <h1>greenleaf.example</h1>
            <p>Checked 16 Dec 2026, 14:04 · 23 pages read · AI answers from Claude with web search</p>
          </div>
          <div className="actions">
            {/* The live check is not open yet, so there is no box to type a site into and no PDF to download. */}
            <button className="btn" type="button" disabled>
              Available with your own report
            </button>
          </div>
        </div>
        <div className="grid2 gap-b">
          <div className="panel pad">
            <div className="small sub">Site health</div>
            <div className="score-big">
              62 <span className="small sub">out of 100</span>
            </div>
            <p className="small sub">Most of the points lost come from three fixable things.</p>
          </div>
          <div className="panel pad">
            <div className="small sub">AI assistants name you in</div>
            <div className="score-big">
              3 <span className="small sub">of 10 answers</span>
            </div>
            <p className="small sub">Your site is cited in 1 of 10.</p>
          </div>
        </div>
        <section className="sec">
          <div className="sec-head">
            <h2>Fix first</h2>
            <p>The top three of 17 findings, in order of effect</p>
          </div>
          <div className="panel">
            <ul className="list">
              <li>
                <span className="tag danger plain">High</span>
                <div>
                  <b>Your home page has no title</b>
                  <div className="small sub">
                    Add a title of 30 to 60 characters that says what you sell and where.
                  </div>
                </div>
              </li>
              <li>
                <span className="tag danger plain">High</span>
                <div>
                  <b>Your robots file blocks AI crawlers</b>
                  <div className="small sub">
                    GPTBot and ClaudeBot are told not to read your site, so assistants cannot learn about you.
                  </div>
                </div>
              </li>
              <li>
                <span className="tag warn plain">Medium</span>
                <div>
                  <b>14 images have no description</b>
                  <div className="small sub">
                    Search engines and screen readers use these to understand a picture.
                  </div>
                </div>
              </li>
            </ul>
          </div>
          <p className="small sub top-gap">The other 14 findings are in the full report.</p>
        </section>
        <section className="sec">
          <div className="sec-head">
            <h2>Questions your buyers ask</h2>
            <p>Put to an AI assistant today</p>
          </div>
          <div className="panel">
            <div className="scroll-x">
              <table className="t">
                <thead>
                  <tr>
                    <th>Question</th>
                    <th>Named</th>
                    <th>Cited</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Where can I buy organic vegetable boxes in Pune?</td>
                    <td>
                      <span className="tag ok plain">Yes</span>
                    </td>
                    <td>
                      <span className="tag plain">No</span>
                    </td>
                  </tr>
                  <tr>
                    <td>Best organic grocery delivery in Mumbai</td>
                    <td>
                      <span className="tag plain">No</span>
                    </td>
                    <td>
                      <span className="tag plain">No</span>
                    </td>
                  </tr>
                  <tr>
                    <td>How do I choose a certified organic supplier?</td>
                    <td>
                      <span className="tag ok plain">Yes</span>
                    </td>
                    <td>
                      <span className="tag ok plain">Yes</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
        <section className="cta panel pad">
          <div>
            <h2 className="cta-h">Want these fixed, and tracked every week?</h2>
            <p className="sub top-gap">
              Create an account, pick SEO and GEO, and the agents start once you have paid and answered one
              questionnaire. You approve everything and can stop any time.
            </p>
          </div>
          <div className="row wrap gap10">
            <Link className="btn primary" href="/sign-up">
              Create an account
            </Link>
            <Link className="btn" href="/#services">
              See services and prices
            </Link>
          </div>
        </section>
      </div>
    </main>
  )
}
