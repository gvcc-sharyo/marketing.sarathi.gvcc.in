'use client'

// Ideas and scripts (docs/mockups/c-ideas.html). Ask the AI for ideas, research and scripts before anything costly is
// made. The screen is built after the trend-and-ideas agent has passed its tests; until then this says what is
// coming, and does not pretend to take requests.
const STEPS = [
  ['You ask, or an agent suggests', 'Agents also write scripts for the content they plan.'],
  ['The AI researches', 'Your website, your posts that did best, competitors’ recent posts and what people search for.'],
  ['You read the script', 'Scene by scene: what is seen and what is said. Change anything.'],
  ['Make it, if you want', 'You see the price first. Nothing is spent until you say yes.'],
] as const

export function IdeasAndScripts() {
  return (
    <main id="content" className="page">
      <div className="page-head">
        <div>
          <h1>
            Ideas and scripts <span className="tag info plain">Coming soon</span>
          </h1>
          <p>
            Ask for ideas, research and scripts before anything costly is made. This will be included in your fee and
            never use your AI credit. A video or picture is made only after you like the script and say yes to its cost.
          </p>
        </div>
      </div>
      <section className="panel pad top-gap-l" aria-labelledby="how">
        <h2 id="how" className="head-18">
          How it will work
        </h2>
        <ol className="stack top-gap-l">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="row top-aligned">
              <span className="tag info plain num-tag">{i + 1}</span>
              <div>
                <b>{title}</b>
                <div className="small sub">{text}</div>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </main>
  )
}
