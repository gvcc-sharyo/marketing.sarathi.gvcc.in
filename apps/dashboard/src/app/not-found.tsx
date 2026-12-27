import { ProblemPage } from '../frame/ProblemPage'

export const metadata = { title: 'Page not found' }

// An address with no page behind it, or a page asked for something that is not there.
export default function NotFound() {
  return (
    <ProblemPage title="This page is not here" text="The address may be mistyped, or the page has moved." />
  )
}
