'use client'
import { ProblemPage } from '../frame/ProblemPage'

// Any page that failed while it was being shown. The error is not shown: the server's log has it (by its digest).
export default function PageError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ProblemPage
      title="Something went wrong"
      text="This page could not be shown just now. Try again, or go to the home page."
      onRetry={() => retry()}
    />
  )
}
