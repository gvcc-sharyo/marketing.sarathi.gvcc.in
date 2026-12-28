'use client'
import { reportSpeed, SPEED_HEADING, speedWords } from './speed-words'

// How fast the main page loads on a phone (Google PageSpeed), for everyone who sees the report. Draws nothing when
// the report has no speed part to read.
export function SpeedBlock({ measurements }: { measurements: Record<string, unknown> | null }) {
  const parsed = reportSpeed.safeParse(measurements?.['speed'])
  if (!parsed.success) return null
  const words = speedWords(parsed.data)
  const rest = words.score === null ? words.lines.slice(1) : words.lines
  return (
    <section className="panel pad stack" aria-labelledby="speed-title">
      <h2 id="speed-title">{SPEED_HEADING}</h2>
      {words.score === null ? (
        <p role="status">{words.lines[0]}</p>
      ) : (
        <p>
          <b>{words.score} out of 100</b> · <b>{words.word}</b>
          <span className="muted"> (Google&apos;s speed score)</span>
        </p>
      )}
      {rest.length > 0 ? (
        <ul className="bullets">
          {rest.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
