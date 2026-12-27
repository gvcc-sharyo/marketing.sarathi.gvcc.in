'use client'
import { ProblemPage } from '../frame/ProblemPage'
import '../styles/globals.css'

// When even the outer frame of every page failed. It replaces the root layout, so it brings its own document and
// styles. The error is not shown.
export default function GlobalError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong</title>
        <ProblemPage
          title="Something went wrong"
          text="The platform could not be shown just now. Try again, or go to the home page."
          onRetry={() => retry()}
        />
      </body>
    </html>
  )
}
