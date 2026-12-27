// A page that could not be shown: what happened in plain words, a way home and, where it can help, Try again. It
// never shows the error itself (a message or code could carry details meant for the logs only).
export function ProblemPage({ title, text, onRetry }: { title: string; text: string; onRetry?: () => void }) {
  return (
    <main id="content" className="page narrow">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <p>{text}</p>
        </div>
      </div>
      <div className="row">
        {/* A plain link, not the client router: after an error the router may be what failed. */}
        <a className="btn primary" href="/">
          Go to the home page
        </a>
        {onRetry ? (
          <button className="btn" type="button" onClick={onRetry}>
            Try again
          </button>
        ) : null}
      </div>
    </main>
  )
}
