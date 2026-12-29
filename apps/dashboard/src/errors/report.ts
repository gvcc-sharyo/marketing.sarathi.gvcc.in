// Tells the platform that a screen broke. The browser talks only to the platform itself (the page's policy allows
// nothing else); the dashboard's server removes personal data and passes the report on (errors/server.ts).
const MOST_PER_PAGE = 5
const sent = new Set<string>()

export function reportScreenError(error: unknown): void {
  try {
    if (error === undefined || error === null) return
    const { name, message, stack, digest } = error as Partial<Error & { digest: string }>
    // A digest marks a failure on the server, which reports it itself with the real words.
    if (digest || name === 'AbortError') return
    const report = {
      name: String(name ?? 'Error').slice(0, 100),
      message: String(message ?? error).slice(0, 1000),
      stack: String(stack ?? '').slice(0, 4000),
      path: window.location.pathname.slice(0, 300),
    }
    const key = `${report.name}:${report.message}`
    if (sent.has(key) || sent.size >= MOST_PER_PAGE) return
    sent.add(key)
    fetch('/report-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Reporting an error must never cause another one.
  }
}
