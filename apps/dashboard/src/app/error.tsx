'use client'
import { useEffect } from 'react'
import { reportScreenError } from '../errors/report'
import { ProblemPage } from '../frame/ProblemPage'

// Any page that failed while it was being shown. The error is not shown: it is reported (errors/report.ts), and
// the server's log has one that happened there (by its digest).
export default function PageError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  useEffect(() => reportScreenError(error), [error])
  return (
    <ProblemPage
      title="Something went wrong"
      text="This page could not be shown just now. Try again, or go to the home page."
      onRetry={() => retry()}
    />
  )
}
